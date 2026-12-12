// Converts an old FBX 6.x ASCII file (3ds Max 2011 era, e.g. game rips) into FBX 7 ASCII text,
// which three.js' FBXLoader understands. Covers what characters need: bones, skinned meshes,
// materials, textures and the bind pose. Old "Takes" animation is dropped.

const ARRAYS = new Set(['Vertices', 'PolygonVertexIndex', 'Edges', 'Normals', 'NormalsIndex', 'Binormals', 'Tangents',
  'UV', 'UVIndex', 'Materials', 'TextureId', 'Colors', 'ColorIndex', 'Smoothing', 'Indexes', 'Weights',
  'Transform', 'TransformLink', 'Matrix']);

function parseTree(text) {
  const root = { key: '', attrs: '', items: [] };
  const stack = [root];
  let last = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === ';') continue;
    const cur = stack[stack.length - 1];
    if (line === '}') { stack.pop(); last = null; continue; }
    if (line[0] === ',' && last) { last.value += line; continue; }
    const m = line.match(/^(\w[\w|]*):\s*(.*)$/);
    if (!m) { if (last) last.value += line; continue; }
    if (m[2].endsWith('{')) {
      const node = { key: m[1], attrs: m[2].slice(0, -1).trim(), items: [] };
      cur.items.push({ node });
      stack.push(node);
      last = null;
    } else {
      last = { key: m[1], value: m[2] };
      cur.items.push({ prop: last });
    }
  }
  return root;
}

const child = (n, k) => n.items.find((i) => i.node && i.node.key === k)?.node;
const prop = (n, k) => n.items.find((i) => i.prop && i.prop.key === k)?.prop.value;
const unq = (s) => (s || '').trim().replace(/^"|"$/g, '');
const attrList = (s) => (s.match(/"[^"]*"|[^,]+/g) || []).map((x) => unq(x));
const nums = (s) => (s || '').split(',').map((x) => x.trim()).filter((x) => x !== '').map(Number);

export function fbx6to7(text) {
  const tree = parseTree(text);
  const objects = child(tree, 'Objects');
  const conns = child(tree, 'Connections');
  if (!objects) throw new Error('FBX 6: no Objects section');
  const out = [];
  const T = (n) => '\t'.repeat(n);
  const ids = new Map([['Model::Scene', 0]]);
  let next = 100000;
  const geoOf = new Map(); // mesh model name -> geometry id
  const meshNodes = new Map();

  const props70 = (node, ind) => {
    out.push(T(ind) + 'Properties70:  {');
    const p60 = child(node, 'Properties60');
    for (const it of p60 ? p60.items : []) {
      if (!it.prop || it.prop.key !== 'Property') continue;
      const m = it.prop.value.match(/^"([^"]*)",\s*"([^"]*)",\s*"([^"]*)"\s*,?(.*)$/);
      if (!m) continue;
      const type = m[2] === 'Vector' ? 'Vector3D' : m[2];   // FBX 6 "Vector" = FBX 7 "Vector3D" (read as numbers)
      out.push(T(ind + 1) + `P: "${m[1]}", "${type}", "", "${m[3]}"` + (m[4].trim() ? ',' + m[4].trim() : ''));
    }
    out.push(T(ind) + '}');
  };
  const emitItems = (node, ind, skip = new Set()) => {
    for (const it of node.items) {
      if (it.prop) {
        if (skip.has(it.prop.key)) continue;
        if (ARRAYS.has(it.prop.key)) {
          const v = it.prop.value.replace(/\s+/g, '');
          out.push(T(ind) + `${it.prop.key}: *${v ? v.split(',').length : 0} {`);
          out.push(T(ind + 1) + 'a: ' + v);
          out.push(T(ind) + '}');
        } else out.push(T(ind) + `${it.prop.key}: ${it.prop.value}`);
      } else if (it.node) {
        if (skip.has(it.node.key) || it.node.key === 'Properties60') continue;
        out.push(T(ind) + `${it.node.key}: ${it.node.attrs} {`);
        emitItems(it.node, ind + 1, skip);
        out.push(T(ind) + '}');
      }
    }
  };

  // ids for everything first (connections and pose nodes refer to names)
  for (const it of objects.items) {
    if (!it.node) continue;
    const [name] = attrList(it.node.attrs);
    if (name && !ids.has(name)) ids.set(name, next++);
  }

  const body = [];
  const MESH_KEYS = new Set(['Vertices', 'PolygonVertexIndex', 'Edges', 'GeometryVersion', 'LayerElementNormal', 'LayerElementUV',
    'LayerElementMaterial', 'LayerElementSmoothing', 'LayerElementColor', 'Layer']);
  for (const it of objects.items) {
    const n = it.node;
    if (!n) continue;
    const [name, type = ''] = attrList(n.attrs);
    const id = ids.get(name);
    const save = out.length;
    if (n.key === 'Model') {
      out.push(`\tModel: ${id}, "${name}", "${type}" {`);
      out.push('\t\tVersion: 232');
      props70(n, 2);
      out.push('\t}');
      if (type === 'Mesh') {
        const gid = next++;
        geoOf.set(name, gid);
        meshNodes.set(name, n);
        out.push(`\tGeometry: ${gid}, "Geometry::${name.replace(/^Model::/, '')}", "Mesh" {`);
        const meshOnly = { items: n.items.filter((i) => (i.prop && MESH_KEYS.has(i.prop.key)) || (i.node && MESH_KEYS.has(i.node.key))) };
        emitItems(meshOnly, 2, new Set(['LayerElement']));
        out.push('\t}');
      }
    } else if (n.key === 'Material') {
      out.push(`\tMaterial: ${id}, "${name}", "" {`);
      out.push('\t\tVersion: 102');
      if (prop(n, 'ShadingModel')) out.push('\t\tShadingModel: ' + prop(n, 'ShadingModel'));
      props70(n, 2);
      out.push('\t}');
    } else if (n.key === 'Texture' || n.key === 'Video') {
      out.push(`\t${n.key}: ${id}, "${name}", "${n.key === 'Video' ? 'Clip' : ''}" {`);
      if (prop(n, 'Type')) out.push('\t\tType: ' + prop(n, 'Type'));
      const fn = prop(n, 'FileName') || prop(n, 'Filename');
      if (fn) out.push('\t\tFileName: ' + fn);
      if (prop(n, 'RelativeFilename')) out.push('\t\tRelativeFilename: ' + prop(n, 'RelativeFilename'));
      props70(n, 2);
      out.push('\t}');
    } else if (n.key === 'Deformer') {
      out.push(`\tDeformer: ${id}, "${name}", "${type}" {`);
      out.push('\t\tVersion: 100');
      emitItems({ items: n.items.filter((i) => i.prop && ['Indexes', 'Weights', 'Transform', 'TransformLink'].includes(i.prop.key)) }, 2);
      out.push('\t}');
    } else if (n.key === 'Pose') {
      out.push(`\tPose: ${id}, "${name}", "${type}" {`);
      out.push('\t\tType: "BindPose"');
      const pns = n.items.filter((i) => i.node && i.node.key === 'PoseNode');
      out.push('\t\tNbPoseNodes: ' + pns.length);
      for (const pn of pns) {
        const nid = ids.get(unq(prop(pn.node, 'Node')));
        if (nid == null) continue;
        out.push('\t\tPoseNode:  {');
        out.push('\t\t\tNode: ' + nid);
        emitItems({ items: pn.node.items.filter((i) => i.prop && i.prop.key === 'Matrix') }, 3);
        out.push('\t\t}');
      }
      out.push('\t}');
    }
    if (out.length > save) body.push(...out.splice(save));
  }

  // connections
  const kindOf = (nm) => nm.split('::')[0];
  const connLines = [];
  const meshMats = new Map(), meshTex = new Map();
  for (const it of conns ? conns.items : []) {
    if (!it.prop || it.prop.key !== 'Connect') continue;
    const [rel, a, b, extra] = attrList(it.prop.value);
    if (!ids.has(a) || !ids.has(b)) continue;
    let to = ids.get(b);
    if (geoOf.has(b)) {
      if (kindOf(a) === 'Deformer') to = geoOf.get(b);          // skins sit on the geometry in FBX 7
      if (kindOf(a) === 'Material') { if (!meshMats.has(b)) meshMats.set(b, []); meshMats.get(b).push(a); }
      if (kindOf(a) === 'Texture') { if (!meshTex.has(b)) meshTex.set(b, []); meshTex.get(b).push(a); continue; }
    }
    connLines.push(`\tC: "${rel}", ${ids.get(a)}, ${to}` + (extra ? `, "${extra}"` : ''));
  }
  for (const [mname, gid] of geoOf) connLines.push(`\tC: "OO", ${gid}, ${ids.get(mname)}`);

  // FBX 6 picks textures per polygon; FBX 7 hangs them on materials. Pair them up by polygon votes.
  for (const [mname, texs] of meshTex) {
    const mats = meshMats.get(mname) || [];
    if (!mats.length) continue;
    const n = meshNodes.get(mname);
    const le = (k) => n.items.find((i) => i.node && i.node.key === k)?.node;
    const lm = le('LayerElementMaterial'), lt = le('LayerElementTexture');
    const pv = nums(prop(n, 'PolygonVertexIndex'));
    const polys = pv.filter((x) => x < 0).length;
    const per = (layer, key) => {
      if (!layer) return () => 0;
      const a = nums(prop(layer, key));
      return unq(prop(layer, 'MappingInformationType')) === 'AllSame' || a.length < polys ? (i) => a[0] || 0 : (i) => a[i];
    };
    const mOf = per(lm, 'Materials'), tOf = per(lt, 'TextureId');
    const votes = new Map();
    for (let i = 0; i < polys; i++) { const k = mOf(i) + ':' + tOf(i); votes.set(k, (votes.get(k) || 0) + 1); }
    const best = new Map();
    for (const [k, c] of votes) { const [m, t] = k.split(':').map(Number); if (!best.has(m) || best.get(m).c < c) best.set(m, { t, c }); }
    for (const [m, { t }] of best) if (mats[m] && texs[t]) connLines.push(`\tC: "OP", ${ids.get(texs[t])}, ${ids.get(mats[m])}, "DiffuseColor"`);
  }

  return [
    '; FBX 7.3.0 project file (converted from FBX 6 by D-Player FX)',
    'FBXHeaderExtension:  {', '\tFBXHeaderVersion: 1003', '\tFBXVersion: 7300', '}',
    'GlobalSettings:  {', '\tVersion: 1000', '\tProperties70:  {', '\t}', '}',
    'Objects:  {', ...body, '}',
    'Connections:  {', ...connLines, '}', '',
  ].join('\n');
}
