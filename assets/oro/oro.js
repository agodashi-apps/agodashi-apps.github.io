// 3D のオロちゃんと仲間（モルモット、デグー、ベルツノガエル、ヒョウモントカゲモドキ）。形は ginger.js・degu.js・frog.js・gecko.js（先に読み込む）、動きと描画はここ（WebGL）。
// 使い方: const w = new Oro.World(canvas, {size: 100, onEvent: name => {}}); w.start();
//   size: 体の長さ（px）。roam: true なら画面の上のほうへも行く（canvas を画面全体に重ねておく）。colors: ["cocoa", "mike"] のように、1 匹ずつの毛色（Oro.COLORS の名前）
//   w.tap(x, y)  canvas の中の位置。オロちゃんに当たれば動いて true
//   w.grab(x, y) → w.drag(x, y) → w.drop()  つかんで運ぶ。grab は、つかめたら true
//   w.scene = "meadow"  遊び場（Oro.SCENES の名前）。先に scenes/parts.js を読み込み、canvas の下に scenes/ の絵を敷いておく（background: 50% <sky>% / cover）
//   w.act("jump")  名前は Oro.ACTIONS
// 座標: x=前（右）、y=上、z=手前。体の長さは約 2.4。
(function (root) {
"use strict";
const { sin, cos, atan2, PI, abs, min, max, exp, random, floor } = Math;
const clamp = (v, a = 0, b = 1) => min(b, max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rnd = (a, b) => a + random() * (b - a);
const pick = list => list[floor(random() * list.length)];

// ---- 行列（列優先の 4×4） ----
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return o;
};
const chain = (...m) => m.reduce(mul);
const T = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const S = (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]);
const RX = a => new Float32Array([1, 0, 0, 0, 0, cos(a), sin(a), 0, 0, -sin(a), cos(a), 0, 0, 0, 0, 1]);
const RY = a => new Float32Array([cos(a), 0, -sin(a), 0, 0, 1, 0, 0, sin(a), 0, cos(a), 0, 0, 0, 0, 1]);
const RZ = a => new Float32Array([cos(a), sin(a), 0, 0, -sin(a), cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const around = (x, y, z, m) => chain(T(x, y, z), m, T(-x, -y, -z));

// ---- 形。ginger.js の中身を取り出す ----
const LEGS = [[-0.48, 0.30], [-0.48, -0.30], [0.41, 0.29], [0.41, -0.29]];   // 足の位置。左後ろ、右後ろ、左前、右前（手前が +z）
const unpack = (text, Type) => new Type(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer);
const bodyMesh = m => ({ pos: unpack(m.pos, Int16Array), nor: unpack(m.nor, Int8Array), w0: unpack(m.w0, Uint8Array), w1: unpack(m.w1, Uint8Array), w2: m.w2 && unpack(m.w2, Uint8Array), w3: m.w3 && unpack(m.w3, Uint8Array), uv: unpack(m.uv, Uint16Array), idx: unpack(m.idx, Uint16Array) });
function ballMesh(rows = 12, cols = 18) {
  const pos = [], idx = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const a = PI * r / rows, b = 2 * PI * c / cols;
    pos.push(sin(a) * cos(b), cos(a), sin(a) * sin(b));
    if (r < rows && c < cols) { const p = r * (cols + 1) + c, q = p + cols + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }
  }
  const f = new Float32Array(pos);
  return { pos: f, nor: f, idx: new Uint16Array(idx) };
}

// ---- 描画 ----
const VS = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec4 aW0; attribute vec4 aW1; attribute vec2 aUv; attribute vec4 aW2; attribute vec4 aW3;
uniform mat4 uBone[16]; uniform mat4 uView; uniform mat4 uTurn; uniform vec3 uInv; uniform float uSize;
varying vec3 vN; varying vec3 vP; varying vec2 vUv;
void main(){
  mat4 m = uBone[0]*aW0.x+uBone[1]*aW0.y+uBone[2]*aW0.z+uBone[3]*aW0.w+uBone[4]*aW1.x+uBone[5]*aW1.y+uBone[6]*aW1.z+uBone[7]*aW1.w
    +uBone[8]*aW2.x+uBone[9]*aW2.y+uBone[10]*aW2.z+uBone[11]*aW2.w
    +uBone[12]*aW3.x+uBone[13]*aW3.y+uBone[14]*aW3.z+uBone[15]*aW3.w;
  m /= m[3][3];
  vP = aPos*uSize; vUv = aUv; vN = mat3(uTurn)*mat3(m)*(aNor*uInv);
  gl_Position = uView*m*vec4(vP,1.0);
}`;
const FS = `
precision mediump float;
varying vec3 vN; varying vec3 vP; varying vec2 vUv;
uniform sampler2D uTex; uniform sampler2D uCoat; uniform float uPlain; uniform vec4 uEye; uniform float uShut;
uniform vec3 uThird; uniform vec3 uIris; uniform vec3 uFur; uniform vec3 uPatch; uniform vec3 uEar; uniform vec3 uNose; uniform vec3 uFoot; uniform float uKind; uniform float uAlpha;
float spot(vec3 p, vec3 at, vec3 r){ return 1.-smoothstep(.90,1.10,length((p-at)/r)); }   // 丸いぶち
void main(){
  if(uKind>2.5){ float d=1.-length(vP.xz); gl_FragColor=vec4(0.,0.,0.,smoothstep(0.,.7,d)*uAlpha); return; }   // 影
  vec3 n=normalize(vN), c=uFur, key=uFur; float shine=0.;
  if(uKind<.5){
    vec3 t=texture2D(uTex,vUv).rgb;   // r=毛の明るさの模様、g=白い柄の所、b=肌（耳・鼻・足）
    vec3 skin=vP.y<.3?uFoot:(vP.x>.9?uNose:uEar);
    vec3 k=texture2D(uCoat,vUv).rgb;   // オロちゃんの毛色。r=金茶の割合、g=口の下の白っぽい毛
    float hair=.30+1.4*t.r;
    if(uPlain>9.5) c=t*(uPlain>10.5?1.02:1.15);   // カエルとヤモリも、元のモデルの絵をそのまま使う
    else if(uPlain>8.5) c=mix(vec3(dot(t,vec3(.3,.59,.11))),t,.82)*mix(t,vec3(.95),.50)*1.05;   // デグー: 元のモデルの絵をそのまま使う
    else if(uPlain<.5) c=mix(mix(uFur,uPatch,k.r),vec3(.62,.50,.42),k.g*.7);
    else {   // ほかの毛色。白い毛（uPatch）の上に、体の場所ごとに色を置く。境目は毛並みに沿って少し乱す
      vec3 q=vP; float az=abs(q.z), m=0., o=0.;
      q.x+=.035*sin(q.y*17.+q.z*9.)+.025*sin(q.z*23.-q.y*11.)+.16*(k.r-.4); q.y+=.03*sin(q.x*15.+q.z*13.); q.z+=.03*sin(q.x*13.+q.y*10.);
      if(uPlain<1.5) m=1.-t.g;   // 茶白: 元のモデルの柄
      else if(uPlain<2.5){   // 白黒（ダッチ）: おしりと、顔の左右が黒。額から鼻筋は白
        m=1.-smoothstep(-.20,-.13,q.x);
        m=max(m,smoothstep(.50,.57,q.x+.25*(q.y-.7))*smoothstep(.085,.13,az+.04*sin(q.x*9.))*(1.-smoothstep(.93,1.0,q.x))*smoothstep(.50,.58,q.y));
        m*=smoothstep(.10,.16,vP.y);
      } else if(uPlain<3.5){   // 三毛: 左右で違う場所に、黒と茶のぶち
        m=max(max(spot(q,vec3(-.85,.85,.10),vec3(.42,.62,.60)),spot(q,vec3(.72,.95,.34),vec3(.30,.36,.26))),spot(q,vec3(.10,.95,-.42),vec3(.34,.50,.36)));
        o=max(max(spot(q,vec3(-.12,.88,.38),vec3(.32,.50,.42)),spot(q,vec3(.74,.92,-.32),vec3(.34,.40,.25))),spot(q,vec3(-.72,.50,-.50),vec3(.34,.40,.36)));
      } else m=max(max(smoothstep(.95,1.07,q.x)*(1.-smoothstep(.80,.92,q.y)),.9*(1.-smoothstep(.10,.22,q.y))),0.);   // ヒマラヤン: 鼻・耳・足だけ濃い
      c=mix(mix(uPatch,uThird,o),uFur,m); float white=(1.-m)*(1.-o);
      hair=mix(hair,.72+.56*t.r,white); c=mix(c,c*vec3(.93,.88,.80),white*k.r*.5);
    }
    key=uPlain<.5?uFur:c*.5; vec3 lid=uPlain<.5||uPlain>8.5?mix(uFur,uPatch,.42):c;
    if(uPlain<8.5) c=mix(c,skin,t.b)*hair;
    vec3 p=vec3(vP.xy,abs(vP.z))-uEye.xyz; float d=length(p)/uEye.w, v=p.y/uEye.w;
    float eye=1.-smoothstep(.86,1.0,d), edge=1.-1.35*uShut+.35*uShut*p.x*p.x/(uEye.w*uEye.w);   // まぶたは上から下りる
    float open=eye*(1.-smoothstep(edge-.12,edge,v))*(1.-smoothstep(.75,.95,uShut));
    if(uPlain>9.5){   // 目も元の絵のまま。閉じるときだけ、まぶた（uFur）をかぶせる
      float cover=eye*smoothstep(edge-.12,edge,v)*step(.1,uShut); c=mix(c,uFur*(.55+.45*smoothstep(.0,.22,abs(v-edge))),cover); open*=.6;
    } else { c=mix(c,lid,eye); c=mix(c,uIris,max(open,eye*(1.-smoothstep(.06,.16,abs(v-edge)))*step(.1,uShut))); }
    shine=open*(smoothstep(.36,.22,length(p.xy/uEye.w-vec2(.22,.38)))+.35*smoothstep(.22,.10,length(p.xy/uEye.w-vec2(-.25,-.35))));
  }
  float l=dot(n,normalize(vec3(-.35,.8,.55)))*.5+.5, rim=pow(1.-max(n.z,0.),2.5);
  if(uKind<.5&&uPlain>9.5&&uPlain<10.5) shine+=.16*pow(max(dot(n,normalize(vec3(-.25,.75,.75))),0.),18.);   // カエルの、ぬれたつや
  c*=.45+.85*l*l+.1*l; c+=rim*.5*(.35+.65*max(n.y,0.))*(key+.04)*step(uKind,.5)+shine;
  gl_FragColor=vec4(min(c,1.)*uAlpha,uAlpha);
}`;
const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
const COLORS = {   // kind は動物の種類（書かなければモルモット）。fur=毛、patch=もう 1 色（cocoa 以外は白い毛）、third=三毛の茶、iris=目。plain は模様: 0=オロちゃんの混ざった毛 1=元のモデルのぶち 2=ダッチ 3=三毛 4=ヒマラヤン
  cocoa: { plain: 0, fur: "#20160e", patch: "#a07243", ear: "#49372a", nose: "#4a362a", foot: "#2b201a" },
  mike: { plain: 3, fur: "#231c19", patch: "#d8cfc2", third: "#a05c28", ear: "#6a4a3c", nose: "#b98478", foot: "#c09486" },
  dutch: { plain: 2, fur: "#211d1d", patch: "#d9d4cc", ear: "#3a302e", nose: "#bb887e", foot: "#c09486" },
  ginger: { plain: 1, fur: "#98592b", patch: "#dbd1c2", ear: "#a8705a", nose: "#bb887a", foot: "#c09486" },
  himalayan: { plain: 4, fur: "#3a2a22", patch: "#dcd3c5", ear: "#35261f", nose: "#33251f", foot: "#3a2a24", iris: "#3c0a0c" },
  degu: { kind: "degu", plain: 9, fur: "#4a2c14", patch: "#c08a4c", ear: "#000000", nose: "#000000", foot: "#000000" },   // fur と patch は、まぶたの色だけに使う
  frog: { kind: "frog", plain: 10, fur: "#6b4420", patch: "#000000", ear: "#000000", nose: "#000000", foot: "#000000" },   // fur は、まぶたの色
  gecko: { kind: "gecko", plain: 11, fur: "#d9a86a", patch: "#000000", ear: "#000000", nose: "#000000", foot: "#000000" },
};
const ATTR = ["aPos", "aNor", "aW0", "aW1", "aUv", "aW2", "aW3"], SIZE = [3, 3, 4, 4, 2, 4, 4];
const MODELS = { pig: () => root.OroModel, degu: () => root.DeguModel, frog: () => root.FrogModel, gecko: () => root.GeckoModel };
const KIND = new Map([[Float32Array, 5126], [Int16Array, 5122], [Int8Array, 5120], [Uint8Array, 5121], [Uint16Array, 5123]]);   // WebGL の型の番号
// 遊び場の草や木。parts.js の絵を、地面に立てた板に貼る。上のほうほど風でゆれる
const PART_VS = `
attribute vec2 aPos; uniform mat4 uView; uniform vec3 uAt; uniform vec3 uBox; uniform vec4 uCut; varying vec2 vUv;
void main(){ vUv=uCut.xy+vec2(aPos.x,1.-aPos.y)*uCut.zw; gl_Position=uView*vec4(uAt+vec3((aPos.x-.5)*uBox.x+uBox.z*aPos.y*aPos.y,aPos.y*uBox.y,0.),1.); }`;
const PART_FS = `
precision mediump float; varying vec2 vUv; uniform sampler2D uTex;
void main(){ vec4 c=texture2D(uTex,vUv); if(c.a<.04) discard; gl_FragColor=c; }`;
class Painter {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) throw new Error("WebGL が使えません");
    this.init();
  }
  init() {
    const gl = this.gl, p = this.main = this.build(VS, FS); this.parts = null; gl.useProgram(p);
    this.u = {};
    for (const n of ["uBone", "uView", "uTurn", "uInv", "uSize", "uTex", "uCoat", "uPlain", "uThird", "uIris", "uEye", "uShut", "uFur", "uPatch", "uEar", "uNose", "uFoot", "uKind", "uAlpha"]) this.u[n] = gl.getUniformLocation(p, n);
    Painter.ball = Painter.ball || ballMesh(); this.ball = this.upload(Painter.ball); this.models = {};
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  build(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    ATTR.forEach((a, i) => gl.bindAttribLocation(p, i, a)); gl.linkProgram(p); return p;
  }
  /** 草や木をまとめて描く。list は奥から順に [名前, x, z, 幅, 高さ, ゆれ] */
  plants(list, view) {
    const gl = this.gl, src = root.OroParts; if (!src) return;
    if (!this.parts) {
      const p = this.build(PART_VS, PART_FS), t = this.parts = { p, u: {}, buf: gl.createBuffer(), ready: false }, img = new Image();
      for (const n of ["uView", "uAt", "uBox", "uCut"]) t.u[n] = gl.getUniformLocation(p, n);
      gl.bindBuffer(gl.ARRAY_BUFFER, t.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      img.onload = () => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex = gl.createTexture()); this.pics = null; t.size = img.width;
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); t.ready = true;
      }; img.src = src.image;
    }
    const t = this.parts; if (!t.ready) return;
    gl.useProgram(t.p); gl.uniformMatrix4fv(t.u.uView, false, view); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.bindBuffer(gl.ARRAY_BUFFER, t.buf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const [name, x, z, w, h, sway] of list) {
      gl.uniform3f(t.u.uAt, x, 0, z); gl.uniform3f(t.u.uBox, w, h, sway); gl.uniform4fv(t.u.uCut, src.at[name].map(v => v / t.size));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.useProgram(this.main); this.now = this.pics = null;
  }
  /** 動物の形と絵。初めて使うときに用意する。絵の準備ができるまでは null */
  model(kind) {
    const gl = this.gl, src = MODELS[kind](); let m = this.models[kind];
    if (!m) {
      const mesh = Painter[kind] = Painter[kind] || bodyMesh(src), pics = [src.image, src.coat || src.image]; let wait = 2;
      m = this.models[kind] = { mesh: this.upload(mesh), eye: src.eye, span: src.span || 1.5, pics: [], ready: false };
      pics.forEach((url, i) => { const img = new Image(); img.onload = () => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.pics[i] = gl.createTexture()); this.pics = null;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); m.ready = !--wait;
      }; img.src = url; });
    }
    return m.ready ? m : null;
  }
  upload(m) {
    const gl = this.gl, buf = (kind, data) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, gl.STATIC_DRAW); b.type = KIND.get(data.constructor); return b; };
    this.now = null;   // 描いている途中に用意することもあるので、次は必ず選び直す
    return { at: [m.pos, m.nor, m.w0, m.w1, m.uv, m.w2, m.w3].map(d => d && buf(gl.ARRAY_BUFFER, d)), idx: buf(gl.ELEMENT_ARRAY_BUFFER, m.idx), n: m.idx.length };
  }
  use(m) {
    if (this.now === m) return;
    const gl = this.gl; this.now = m;
    m.at.forEach((b, i) => {
      if (!b) { gl.disableVertexAttribArray(i); gl.vertexAttrib4f(i, i === 2 ? 1 : 0, 0, 0, 0); return; }
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, SIZE[i], b.type, b.type !== gl.FLOAT, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  }
  begin(view, turned) {
    const gl = this.gl; this.now = this.pics = this.pre = null; gl.uniform1i(this.u.uCoat, 1);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(this.u.uView, false, view); gl.uniformMatrix4fv(this.u.uTurn, false, turned);
  }
  skin(kind, bones, c, shut) {
    const gl = this.gl, u = this.u, m = this.model(kind), all = new Float32Array(256); if (!m) return;
    bones.forEach((b, i) => all.set(this.pre ? mul(this.pre, b) : b, i * 16));   // pre は、遊び場の奥で小さく見せるための縮小
    if (this.pics !== m.pics) { this.pics = m.pics; m.pics.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); }
    this.use(m.mesh); gl.uniform4fv(u.uEye, m.eye);
    gl.uniformMatrix4fv(u.uBone, false, all); gl.uniform3f(u.uInv, 1, 1, 1); gl.uniform1f(u.uSize, m.span); gl.uniform1f(u.uShut, shut); gl.uniform1f(u.uPlain, c.plain);
    gl.uniform3fv(u.uThird, c.third || c.fur); gl.uniform3fv(u.uIris, c.iris || [0.02, 0.012, 0.01]); gl.uniform3fv(u.uFur, c.fur); gl.uniform3fv(u.uPatch, c.patch); gl.uniform3fv(u.uEar, c.ear); gl.uniform3fv(u.uNose, c.nose); gl.uniform3fv(u.uFoot, c.foot);
    gl.uniform1f(u.uKind, 0); gl.uniform1f(u.uAlpha, 1);
    gl.drawElements(gl.TRIANGLES, m.mesh.n, gl.UNSIGNED_SHORT, 0);
  }
  /** 丸い部品。kind: 1=ふつう 3=影 */
  dot(m, r, color, kind = 1, alpha = 1) {
    const gl = this.gl, u = this.u, all = new Float32Array(256); all.set(this.pre ? chain(this.pre, m, S(...r)) : mul(m, S(...r)));
    this.use(this.ball);
    gl.uniformMatrix4fv(u.uBone, false, all); gl.uniform3f(u.uInv, 1 / r[0] ** 2, 1 / r[1] ** 2, 1 / r[2] ** 2); gl.uniform1f(u.uSize, 1);
    gl.uniform3fv(u.uFur, color); gl.uniform1f(u.uKind, kind); gl.uniform1f(u.uAlpha, alpha);
    if (kind === 3) gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES, this.ball.n, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);
  }
}

// ---- 動き ----
// 1 つの動き = {d: 秒数（省くと自分で終わりを返す）, f(p, t, dt, pig): 目標の姿勢 p を書く。true を返すと終わり, k: 姿勢の移り変わりの速さ}
const REST = { low: 0, pitch: 0, hipY: 0, hipPitch: 0, chestY: 0, stretch: 0, yaw: 0, nod: 0, tilt: 0, mouth: 0, jaw: 0, eye: 1, squash: 0, stand: 0, gait: 0, roll: 0, tail: 0, wag: 0, paw: 0, puff: 0, fat: 0, lick: 0, quiver: 0 };   // tail=しっぽを上げる、wag=しっぽを横へ、paw=両手を口へ（デグー）、puff=のどをふくらます、fat=体をふくらます（カエル）、lick=舌を出す、quiver=しっぽの先を震わせる（ヤモリ）
const SIDE = 0.16, FRONT = 0.50;   // 歩くときと、止まっているときの、こちらへの向き具合
// 足先の動き。接地しているあいだは後ろへ流れ、離れたら持ち上げて前へ戻す
const foot = (phase, stance, reach, lift) => {
  const t = (phase % 1 + 1) % 1;
  if (t < stance) return [reach * (1 - 2 * t / stance), 0];
  const s = (t - stance) / (1 - stance); return [-reach * cos(PI * s), lift * sin(PI * s)];
};
const GAIT = {   // offs は LEGS の順。歩き: 後ろ→同じ側の前→反対の後ろ→前。走り: 後ろ 2 本でけって、前 2 本で着く
  walk: { offs: [0, 0.5, 0.75, 0.25], stance: 0.62, reach: 0.15, lift: 0.09, hz: 2.5 },
  run: { offs: [0, 0.07, 0.50, 0.58], stance: 0.36, reach: 0.32, lift: 0.15, hz: 3.3 },
  step: { offs: [0, 0.5, 0.5, 0], stance: 0.5, reach: 0.07, lift: 0.10, hz: 4.5 },
};
const speed = g => 2 * g.reach / g.stance * g.hz;
const turn = (to, rate = 6) => ({ k: 16, f(p, t, dt, pig) {
  this.goal ??= typeof to === "function" ? to(pig) : to; const d = this.goal - pig.h;   // 行き先の向きは最初に 1 回だけ決める
  p.gait = 1; pig.gaitKind = "step"; p.yaw = clamp(d * 0.9, -0.7, 0.7);   // 頭が先に向き、体がついていく
  pig.h += clamp(d * 9, -rate, rate) * dt * smooth(0, 0.12, t);
  return abs(d) < 0.05 || t > 2;
} });
// 画面の上や下へは、ななめに進む。真上や真下には行かない。行きたい高さ（pig.aim）を画面全体から決め、着いたら次を決める
const trip = (pig, kind, dist, from = pig, right = random() < (from.x < (pig.left + pig.right) / 2 ? 0.8 : 0.2)) => {
  const x = clamp(from.x + (right ? dist : -dist), pig.left, pig.right), reach = abs(x - from.x) * (kind === "run" ? 0.8 : 0.6) * rnd(0.6, 1);
  if (!(abs(pig.aim - from.up) > 0.3) || pig.aim > pig.top) pig.aim = rnd(0, pig.top);
  const up = clamp(from.up + clamp(pig.aim - from.up, -reach, reach), 0, pig.top);
  const slope = clamp((up - from.up) / max(0.5, abs(x - from.x)), -0.8, 0.8), tilt = SIDE - slope * 0.55, to = { x, up, right };
  return Object.assign([turn(right ? tilt : PI - tilt, kind === "run" ? 10 : 6), go(kind, to)], { to });
};
const go = (kind, to) => ({ k: 12, f(p, t, dt, pig) {
  this.dir ??= to.x >= pig.x ? 1 : -1;
  const left = (to.x - pig.x) * this.dir, g = GAIT[kind], ease = smooth(0, 0.25, t) * clamp(left / (kind === "run" ? 1.2 : 0.2), 0.25, 1);
  p.gait = 0.4 + 0.6 * ease; pig.gaitKind = kind; pig.rate = 0.5 + 0.5 * ease;
  const rise = (to.up - pig.up) / max(0.1, left), way = speed(g) * p.gait * pig.rate * dt / Math.hypot(1, rise);
  pig.x += this.dir * way; pig.up += clamp(rise * way, -speed(g) * dt, speed(g) * dt);
  if (kind === "run") p.nod = 0.05; else { p.nod = -0.04 + 0.04 * sin(t * 5); p.yaw = 0.10 * sin(t * 2.1); }
  return left < 0.06;
} });
const inward = pig => pig.x < (pig.left + pig.right) / 2 ? SIDE : PI - SIDE;   // 広いほうを向く
const facing = pig => cos(pig.h) >= 0 ? FRONT : PI - FRONT;
const head = { yaw: 0, nod: 0, next: 0 };
const still = (a, b) => ({ d: rnd(a, b), k: 7, look: { ...head }, f(p, t) {   // 止まる。ときどき向きを変えて、あとはじっとする
  const l = this.look;
  if (t > l.next) { l.next = t + rnd(0.9, 2.4); l.yaw = random() < 0.35 ? 0 : rnd(-0.6, 0.6); l.nod = rnd(-0.08, 0.22); }
  p.yaw = l.yaw; p.nod = l.nod; p.low = 0;
} });
const chew = d => ({ d, k: 30, f(p, t) {   // もごもご。数回かんでは、ひと休み
  const on = t % 1.5 < 1.1 ? 1 : 0, w = t * 2 * PI * 4.2;
  p.mouth = on * (0.16 + 0.14 * sin(w)); p.jaw = on * 0.030 * sin(w / 2); p.nod = 0.03 + on * 0.025 * sin(w);
} });
const yawn = () => ({ d: 2.3, k: 9, f(p, t) {
  const a = smooth(0.2, 0.9, t) * smooth(1.9, 1.5, t);
  p.mouth = a; p.nod = 0.5 * a - 0.12 * smooth(1.8, 2.1, t); p.eye = 1 - smooth(0.4, 0.8, t) * smooth(2.0, 1.75, t); p.stretch = 0.07 * a;
  p.tilt = 0.10 * sin(t * 9) * a;
} });
const jump = (high, twist) => ({ d: 0.86, k: 40, f(p, t, dt, pig) {   // ポップコーンジャンプ
  const up = 0.17, air = 0.46, s = clamp((t - up) / air);
  if (t < up) { p.low = 0.03; p.squash = 0.16 * smooth(0, up, t); return; }
  if (t < up + air) {
    pig.y = high * 4 * s * (1 - s); pig.twist = twist * sin(PI * s);
    p.pitch = 0.42 * sin(2 * PI * s); p.yaw = -twist * 0.9 * sin(PI * s); p.hipPitch = -0.45 * sin(PI * s); p.roll = twist * 0.35 * sin(PI * s);
    p.squash = -0.08; pig.kick = sin(PI * s); p.nod = 0.25 * sin(PI * s);
    return;
  }
  if (pig.y || !this.down) { pig.y = 0; pig.twist = 0; pig.kick = 0; this.down = true; pig.event("land"); }
  p.squash = 0.18 * smooth(0.23, 0, t - up - air); p.low = 0.03 * smooth(0.2, 0, t - up - air);
} });
const spin = () => { let from = null; const way = pick([-1, 1]), n = pick([1, 2, 2]), d = 0.35 + 0.62 * n; return { d, k: 14, f(p, t, dt, pig) {
  from ??= pig.h;
  pig.h = from + way * 2 * PI * n * smooth(0, d, t); p.yaw = way * 0.75 * sin(PI * t / d); p.roll = -way * 0.10 * sin(PI * t / d);
  p.gait = 1; pig.gaitKind = "step"; pig.rate = 1.5;
  if (t + dt >= d) pig.h = from;
} }; };
const poop = () => { const n = pick([2, 3, 3, 4]); let out = 0; return { d: 0.9 + n * 0.42, k: 10, f(p, t, dt, pig) {
  p.hipY = -0.05; p.hipPitch = 0.16; p.nod = 0.10; p.stretch = -0.05;
  const w = t - 0.6 - out * 0.42; p.hipPitch += 0.08 * sin(t * 15);
  if (out < n && w > 0) { out++; pig.drop(); }
} }; };
// 食べる。目の前に出てきた食べ物を、頭を下げて一口取り、顔を上げてもぐもぐ。n 回くり返す
const eat = (kind, n) => { const lead = kind === "mikan" ? 1.5 : 0.9, beat = kind === "mikan" ? 2.1 : 2.4; let took = 0; return { d: lead + n * beat + 0.2, k: 13, f(p, t, dt, pig) {
  if (!this.food) { const s = cos(pig.h) >= 0 ? 1 : -1; this.food = { pig, kind, n, left: n, t: 0, x: pig.x + s * 1.42, z: pig.z + 0.10, s, gone: 0 }; pig.world.foods.push(this.food); }
  if (t < lead) { p.nod = -0.16 * smooth(0.3, 0.8, t); p.mouth = 0; pig.snack = null; return; }
  const i = min(n - 1, floor((t - lead) / beat)), q = t - lead - i * beat, down = smooth(0, 0.3, q) * smooth(0.75, 0.5, q);
  p.nod = -0.50 * down; p.stretch = 0.08 * down; p.pitch = -0.08 * down;
  if (q > 0.45 && took <= i) { took = i + 1; this.food.left--; pig.snack = { kind, size: 1 }; }
  if (pig.snack) {   // 口からはみ出した分が、だんだん短くなる
    pig.snack.size = 1 - smooth(0.7, beat - 0.15, q); const w = t * 2 * PI * 5;
    p.mouth = 0.14 + 0.11 * sin(w); p.jaw = 0.028 * sin(w / 2); p.nod += 0.03 * sin(w) + 0.06 * smooth(0.7, 1, q);
    if (pig.snack.size < 0.04) pig.snack = null;
  }
  if (t + dt * 2 >= this.d) { pig.snack = null; this.food.left = 0; }
} }; };
const stand = () => ({ d: rnd(2.2, 3.4), k: 8, f(p, t) {   // 立ち上がって、きょろきょろ
  const a = smooth(0, 0.35, t) * smooth(this.d, this.d - 0.35, t); p.stand = a; p.nod = -0.35 * a; p.yaw = 0.5 * sin(t * 2.4) * a;
} });
const sleep = d => ({ d, k: 3, sleeping: true, f(p, t, dt, pig) {
  p.low = 0.03; p.eye = 0; p.nod = -0.30; p.yaw = 0.22; p.tilt = 0.06; p.squash = 0.13 + 0.035 * sin(t * 2 * PI / 2.8);
  if (t > 1.2 && t > (this.z || 0)) { this.z = t + 1.5; pig.world.zs.push({ pig, t: 0, s: rnd(-0.1, 0.1) }); }
} });
// つかまれて、ぶら下がっている間。指（pig.held）についていき、足をばたばたさせる
const hang = () => ({ k: 14, f(p, t, dt, pig) {
  const to = pig.held; if (!to) return true;
  const a = 1 - exp(-dt * 24), dx = to.x - pig.x, du = to.up - pig.up, s = cos(pig.h) >= 0 ? 1 : -1;
  pig.x += dx * a; pig.up += du * a; pig.y += (0.35 - pig.y) * a;
  this.v = max((this.v || 0) * exp(-dt * 6), Math.hypot(dx, du) * a / dt);   // 少し前までの速さ
  if (abs(dx) > 0.25) this.face = dx > 0 ? FRONT : PI - FRONT;   // 運ばれるほうを向く
  if (this.face != null) pig.h += (this.face - pig.h) * (1 - exp(-dt * 12));
  if (to.over <= 0) this.hit = false;
  else if (!this.hit && to.over > 0.12 && Math.hypot(dx, du) < 0.5) { this.hit = true; pig.hurt = { t: 0, side: to.side, power: clamp(this.v / 22, 0.45, 1) }; pig.event("bump"); }   // 画面の端にぶつかった
  p.pitch = 0.30 - clamp(dx * s * 0.5, -0.5, 0.5); p.hipPitch = 0.25 + 0.08 * sin(t * 11); p.squash = -0.06; p.nod = 0.1; p.yaw = 0.25 * sin(t * 3);
  pig.kick = 0.55 + 0.45 * sin(t * 16);
  const h = pig.hurt; if (!h) return;
  const b = h.power * exp(-h.t * 5), pain = smooth(2.0, 1.2, h.t);   // 端に押されてつぶれ、目をつぶって震える
  p.squash += (h.side ? -0.55 : 0.50) * b; p.eye = 1 - pain; p.nod -= 0.35 * pain * h.power; p.tilt = 0.16 * sin(h.t * 34) * pain * h.power; p.yaw *= 1 - pain; pig.kick *= 1 - 0.7 * pain;
} });
const dizzy = () => ({ k: 12, f(p, t, dt, pig) {   // ぶつけたあと、下ろされてもしばらく痛そうにする
  const h = pig.hurt; if (!h) return true;
  if (t <= dt) h.t = min(h.t, 0.4);
  const a = smooth(2.5, 1.9, h.t);
  p.low = 0.05 * a; p.eye = h.t < 1.5 ? 0 : 0.5 + 0.5 * sin(h.t * 14); p.nod = -0.30 * a; p.tilt = 0.20 * sin(h.t * 5) * a; p.yaw = 0.45 * sin(h.t * 11) * smooth(1.4, 1.7, h.t) * a; p.mouth = 0.14 * a; p.squash = 0.07 * a;
} });
const fall = () => { let v = 0; return { k: 30, f(p, t, dt, pig) {   // 下ろす
  v += 14 * dt; pig.y -= v * dt; pig.kick = 0.3;
  if (pig.y > 0) return;
  pig.y = 0; if (pig.up > pig.top + 0.01) { pig.up = max(pig.top, pig.up - min(v, 20) * dt); return; }   // 空の高い所で放したときは、地面まで落ちる
  pig.kick = 0; pig.event("land"); return true;
} }; };
const land = () => ({ d: 0.28, k: 40, f(p, t) { p.squash = 0.18 * smooth(0.28, 0, t); } });
const zigzag = (pig, kind, n, dist) => {   // n 回折り返しながら進む
  const all = []; let from = pig, right;
  for (; n; n--) { const t = trip(pig, kind, dist(), from, right); all.push(...t); from = t.to; right = !from.right; }
  return all;
};
const ACTIONS = {
  stop: p => [turn(facing), still(2.5, 5.5)],
  walk: p => zigzag(p, "walk", p.world.roam ? pick([1, 2, 2, 3]) : 1, () => rnd(1.5, 7)),
  run: p => zigzag(p, "run", pick([1, 2, 2, 3, 4]), () => rnd(5, 99)),
  yawn: p => [turn(facing), yawn(), still(0.8, 1.5)],
  chew: p => [turn(facing), chew(rnd(3, 5.5))],
  spin: p => [spin()],
  jump: p => Array.from({ length: pick([1, 2, 2, 3]) }, () => jump(rnd(0.75, 1.25), pick([-1, 1]) * rnd(0.4, 0.9))),
  poop: p => { const h = inward(p); return [turn(h), poop(), still(0.4, 0.8), ...trip(p, "walk", rnd(2, 3.5), p, cos(h) > 0)]; },
  grass: p => [turn(inward(p)), eat("grass", pick([3, 4])), chew(rnd(1.2, 2.2))],
  mikan: p => [turn(inward(p)), eat("mikan", pick([4, 5])), chew(rnd(1, 1.8)), ...(random() < 0.5 ? [jump(0.8, pick([-0.6, 0.6]))] : [])],
  stand: p => [turn(facing), stand()],
  sleep: p => [turn(facing), yawn(), sleep(rnd(14, 28))],
};
const IDLE = { stop: 26, walk: 30, run: 9, yawn: 4, chew: 8, grass: 9, mikan: 5, spin: 3, jump: 4, poop: 4, stand: 6, sleep: 5 };   // ひとりでいるときの出やすさ
const TAP = { run: 2, yawn: 1.5, chew: 1.5, spin: 3, jump: 4, poop: 1.5, stand: 2, walk: 1, grass: 2, mikan: 2 };
const draw = (table, not) => {
  const list = Object.entries(table).filter(([n]) => n !== not); let r = random() * list.reduce((a, b) => a + b[1], 0);
  for (const [n, w] of list) if ((r -= w) < 0) return n;
  return list[0][0];
};

const WORM = [0.80, 0.55, 0.25], PINK = [0.86, 0.42, 0.44], PELLET = [0.46, 0.40, 0.20], STAR = [0.98, 0.80, 0.20], SAND = [0.80, 0.70, 0.52], GREEN = [[0.43, 0.52, 0.20], [0.60, 0.62, 0.30], [0.34, 0.45, 0.17]], ORANGE = [0.95, 0.46, 0.06], PEEL = [0.93, 0.40, 0.05];
const HAY = Array.from({ length: 26 }, (_, i) => { const r = k => { const v = sin(i * 91.7 + k * 37.3) * 4375.5; return v - floor(v); }; return { a: r(1) * PI, t: r(2) * 0.5 - 0.1, x: (r(3) - 0.5) * 0.34, z: (r(4) - 0.5) * 0.34, y: 0.03 + r(5) * 0.16, l: 0.20 + r(6) * 0.16, c: i % 3 }; });
function drawFood(paint, f) {
  const z = f.size || 1, at = mul(T(f.x, 0, f.z), S(z, z, z)), out = smooth(1.2, 0, f.gone);
  if (f.kind === "grass") {   // 干し草の山。食べるたびに減る
    const n = HAY.length * f.left / f.n, pop = smooth(0, 0.35, f.t);
    HAY.forEach((h, i) => { const s = pop * (i < n ? 1 : i < 3 ? out : 0); if (s > 0.02) paint.dot(chain(at, T(h.x, h.y * s, h.z), RY(h.a), RZ(h.t)), [h.l * s, 0.014, 0.020], GREEN[h.c]); });
    return;
  }
  if (f.kind === "worm") {   // くねくね動く虫。落ちてくる
    const fall = max(0, 1 - f.t / 0.3), s = smooth(0, 0.08, f.t) * out; if (s < 0.02) return;
    for (let i = 0; i < 9; i++) { const u = (i - 4) / 4; paint.dot(mul(at, T(u * 0.15, 0.035 + 1.0 * fall * fall + 0.018 * max(0, sin(f.t * 7 + i)), 0.05 * sin(f.t * 8 + i * 0.9))), [0.030 * s, 0.028 * s, 0.028 * s], i === 0 || i === 8 ? [0.45, 0.24, 0.10] : WORM); }
    return;
  }
  if (f.kind === "pellet") {   // ペレット。ぱらぱらと落ちてくる
    for (let i = 0; i < f.left * 2; i++) { const h = HAY[i], fall = max(0, 1 - (f.t - i * 0.04) / 0.22), s = smooth(0, 0.05, f.t - i * 0.04); if (s > 0.02) paint.dot(chain(at, T(h.x * 0.8, 0.05 + 1.2 * fall * fall, h.z * 0.8), RY(h.a)), [0.11 * s, 0.05 * s, 0.05 * s], PELLET); }
    return;
  }
  // みかん: 落ちてきて弾み、皮がむけて、房を 1 つずつ食べる
  const fall = max(0, 1 - f.t / 0.45), y = f.t < 0.45 ? 2.2 * fall * fall : 0.25 * abs(sin((f.t - 0.45) * 8)) * smooth(0.85, 0.45, f.t), open = smooth(0.95, 1.25, f.t);
  if (open < 1) {
    const s = 1 - open * 0.25; paint.dot(mul(at, T(0, y + 0.27 * s, 0)), [0.31 * s, 0.27 * s, 0.31 * s], PEEL);
    paint.dot(mul(at, T(0, y + 0.535 * s, 0)), [0.05, 0.02, 0.05], GREEN[2]); paint.dot(chain(at, T(0.08, y + 0.56 * s, 0), RZ(0.4)), [0.11, 0.015, 0.05], GREEN[2]);
  }
  if (!open) return;
  for (let i = 0; i < 5; i++) { const s = open * out; if (s > 0.02) paint.dot(chain(at, RY(i * 2 * PI / 5), T(0.22 * s, 0.025, 0), RZ(0.12)), [0.19 * s, 0.022, 0.12 * s], PEEL); }
  for (let i = 0; i < f.left * 2; i++) paint.dot(chain(at, RY(i * PI / f.n + 0.3), T(0.12, 0.19, 0)), [0.115 * open, 0.17 * open, 0.06 * open], ORANGE);
}

// 大きさ。size=形の倍率、edge=画面の端から体の中心まで、wide と tall=指で触れる範囲、deep=奥行きの重なりを避ける幅、shade=影、head=頭の位置（前、上）、rear=おしりの位置、pellet=フンの大きさ
const BODY = {
  pig: { size: 1, edge: 1.3, wide: 1.25, tall: 1.5, deep: 0.35, shade: [1.3, 0.74], head: [0.70, 1.50], rear: 1.18, pellet: 1 },
  degu: { size: 0.45, edge: 0.48, wide: 0.48, tall: 0.62, deep: 0.17, shade: [0.36, 0.19], head: [0.25, 0.62], rear: 0.38, pellet: 0.40 },   // 体長はモルモットの 1/3
  frog: { size: 0.48, edge: 0.50, wide: 0.50, tall: 0.52, deep: 0.28, shade: [0.48, 0.46], head: [0.26, 0.56], rear: 0.42, pellet: 0.75 },
  gecko: { size: 1, edge: 1.05, wide: 0.95, tall: 0.62, deep: 0.26, shade: [0.80, 0.22], head: [0.84, 0.72], rear: 0.42, pellet: 0.70 },   // しっぽも入れて、モルモットより少し短い
};

class Pig {
  get kind() { return "pig"; }
  get moves() { return ACTIONS; }
  get idle() { return IDLE; }
  get taps() { return TAP; }
  get body() { return BODY.pig; }
  constructor(world, color = "cocoa") {
    Object.assign(this, { world, x: 0, z: 0, y: 0, h: FRONT, twist: 0, kick: 0, gaitKind: "walk", rate: 1, phase: 0, p: { ...REST }, queue: [], t: 0, blink: 2, age: rnd(0, 9), name: "" });
    this.paint(color);
  }
  paint(color) { this.color = color; const c = typeof color === "string" ? COLORS[color] : color; this.c = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === "string" ? hex(v) : v])); }
  get far() { return this.world.far(this.up); }   // 遊び場では、奥ほど小さい
  get left() { return this.world.left + this.body.edge * this.far; }
  get right() { return max(this.left + 0.01, this.world.right - this.body.edge * this.far); }
  /** 画面の下からの高さ。奥へ行くほど画面の上に見えるので、z で持つ */
  get up() { return -this.z * sin(this.world.tilt); }
  set up(v) { this.z = -v / sin(this.world.tilt); }
  get top() { const w = this.world; return w.roam || w.place ? w.roof : min(w.roof, 0.35 * (w.pigs.length - 1)); }
  event(name) { this.world.onEvent(name, this); }
  act(name) { if (this.held) return; this.clear(); this.name = name; this.queue = (this.moves[name] || this.moves.stop)(this); this.y = 0; }
  clear() { this.t = this.twist = this.kick = 0; this.snack = this.hurt = null; this.world.foods.forEach(f => { if (f.pig === this) f.left = 0; }); this.h = this.level(this.h); }
  hold() { this.clear(); this.name = "hold"; this.aim = undefined; this.queue = [hang(), fall(), land(), dizzy(), still(3, 6)]; }   // 置いたあとは、しばらくそこにいる
  level(h) { return ((h + PI / 2) % (2 * PI) + 2 * PI) % (2 * PI) - PI / 2; }   // 回転の途中で動きを変えても、ぐるぐる戻らないように
  tap() {
    this.event("tap");
    if (this.queue[0] && this.queue[0].sleeping) { this.clear(); this.name = "jump"; this.queue = this.startle(); return; }   // 寝ているところを起こされて、びっくり
    this.act(draw(this.taps, this.name));
  }
  get lying() { return 0.2; }   // 寝ているときに、頭が下がる量
  startle() { return [jump(0.6, 0.3), still(1, 2)]; }
  drop() {
    const b = this.h, s = this.body.pellet * (1 + rnd(-0.12, 0.12)), back = this.body.rear;
    this.world.poops.push({ x: this.x - cos(b) * back, y: 0.24 * this.body.size, z: this.z - sin(b) * back + rnd(-0.07, 0.07), vx: -cos(b) * rnd(0.3, 0.8), vz: -sin(b) * 0.3, vy: 0.4, t: 0, s, a: rnd(0, PI) });
    this.event("poop");
  }
  step(dt) {
    this.age += dt; this.t += dt;
    if (!this.queue.length) { if (this.world.auto) this.act(draw(this.idle, this.name)); else this.queue = [still(2, 4)]; this.t = 0; }
    const q = this.queue[0], g = { ...REST }, x = this.x, up = this.up, k = this.held ? 1 : this.far; this.rate = 1;
    if (q.f(g, this.t, dt, this) || q.d && this.t >= q.d) { this.queue.shift(); this.t = 0; }
    if (k < 1) { this.x = x + (this.x - x) * k; this.up = up + (this.up - up) * k; }   // 奥では、歩幅も小さい
    this.x = clamp(this.x, this.left, this.right);
    this.up = clamp(this.up, 0, this.held || this.up > this.world.roof ? this.world.lid + 0.8 : this.world.roof); if (!this.held && this.up > this.top) this.up = max(this.top, this.up - 9 * dt);   // 下のほうだけのときに上で放したら、すべり降りる
    const a = 1 - exp(-dt * (q.k || 12)), p = this.p;
    for (const n in REST) p[n] += (g[n] - p[n]) * a;
    const G = GAIT[this.gaitKind]; this.phase += G.hz * this.rate * dt * (p.gait > 0.02 ? 1 : 0);
    if ((this.blink -= dt) < -0.13) this.blink = rnd(1.5, 5);
    if (this.hurt && (this.hurt.t += dt) > 2.6) this.hurt = null;
  }
  draw(paint) {
    const p = this.p, G = GAIT[this.gaitKind], w = 2 * PI * this.phase, run = this.gaitKind === "run" ? p.gait : 0, walk = this.gaitKind === "walk" ? p.gait : 0, c = this.c;
    const breath = 0.008 * sin(this.age * 2 * PI * 1.3);
    // 走ると背中が丸まって伸びる。歩きは腰を少し左右に振るだけ
    const stretch = p.stretch + run * (0.02 + 0.10 * sin(w - 0.6)), hipY = p.hipY + run * 0.065 * sin(w + 2.6), chestY = p.chestY + run * 0.07 * sin(w - 0.4) + breath;
    const bob = run * 0.07 * max(0, sin(w - 0.9)) + walk * 0.012 * sin(2 * w), sq = p.squash;
    const lift = 0.05 * walk + 0.10 * run;   // 毛が地面すれすれなので、歩くときは体を少し浮かせて足を見せる
    const base = chain(T(this.x, this.y + bob, this.z), RY(-(this.h + this.twist)), RX(p.roll + walk * 0.035 * sin(w)), around(0, 0.6, 0, RZ(p.pitch)), S(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5));
    const up = chain(base, around(-0.62, 0.15, 0, RZ(p.stand * 0.95)));
    const hip = chain(up, T(-stretch, hipY + lift - p.low, 0), around(-0.3, 0.6, 0, mul(RZ(p.hipPitch + run * 0.16 * sin(w + 0.5)), RY(walk * 0.07 * sin(w)))));
    const chest = chain(up, T(stretch, chestY + lift - p.low, 0), around(0.1, 0.6, 0, mul(RZ(-run * 0.10 * sin(w + 0.3)), RY(-p.yaw * 0.25))));
    const skull = chain(chest, around(0.35, 0.72, 0, chain(RY(-p.yaw * 0.7), RZ(p.nod + run * 0.08 * sin(w)), RX(p.tilt))));
    const m = p.mouth, sniff = 0.006 * sin(this.age * 23) * (p.eye > 0.5 ? 1 : 0);
    const jaw = chain(skull, T(0, -0.01 * m, p.jaw), around(0.74, 0.66, 0, RZ(-0.42 * m)));
    const legs = LEGS.map(([lx, lz], i) => {
      const [fx, fy] = foot(this.phase + G.offs[i], G.stance, G.reach, G.lift), back = i < 2, k = this.kick;
      const dx = fx * p.gait + (back ? -0.34 * k : 0.14 * k) + (back ? 0 : stretch * 0.5), dy = fy * p.gait + (back ? 0.10 * k : 0.05 * k);
      const bend = back ? clamp(-dx, 0, 0.5) * 1.9 : -dx * 0.8;
      return chain(back ? base : up, T(dx, dy, 0), around(lx, 0.05, lz, RZ(-bend - (back ? 0 : p.stand * 0.6))));
    });
    paint.skin("pig", [hip, chest, mul(skull, T(0, sniff, 0)), jaw, ...legs], c, 1 - min(p.eye, this.blink < 0 ? 0 : 1));
    if (this.snack) {
      const z = this.snack.size, lip = chain(skull, T(1.04, 0.585, p.jaw));
      if (this.snack.kind === "grass") for (const [r, o, l] of [[-0.5, 0.5, 0.34], [-0.15, -0.6, 0.28], [0.12, 0.1, 0.22]]) paint.dot(chain(lip, RY(o), RZ(r), T(l * z, 0, 0)), [l * z + 0.02, 0.016, 0.022], GREEN[l > 0.3 ? 0 : 1]);
      else paint.dot(chain(lip, RZ(-0.3), T(0.05 * z, -0.01, 0)), [0.13 * z + 0.01, 0.075 * z, 0.075 * z], ORANGE);
    }
    if (m > 0.12 && !this.snack) {   // 口の中。あくびで大きく開くと、歯と舌が見える
      const mouth = chain(skull, T(1.010 - 0.03 * m, 0.600 - 0.080 * m, p.jaw * 0.5), RZ(-0.45 - 0.2 * m));
      paint.dot(mouth, [0.085, 0.115 * m, 0.035 + 0.055 * m], [0.22, 0.05, 0.05]);
      paint.dot(mul(mouth, T(0.045, -0.045 * m, 0)), [0.04, 0.04 * m, 0.05 * m], [0.85, 0.42, 0.42]);
      for (const s of [1, -1]) paint.dot(mul(mouth, T(0.065, 0.062 * m, s * 0.016)), [0.016, 0.040 * m, 0.014], [0.98, 0.95, 0.88]);
    }
  }
}

// ---- デグー ----
// 本物の動画に合わせた動き。ふだんは背中を丸めて座り、地面をかぎながら数歩ずつ移る。ときどき、曲がりながらスルッと走る。頭は小さくすばやく動かし、そこで止める
const DEGU_LEGS = [[-0.50, 0.33], [-0.50, -0.33], [0.13, 0.22], [0.13, -0.22]];   // 左後ろ、右後ろ、左前、右前
Object.assign(GAIT, {
  scurry: { offs: [0, 0.5, 0.55, 0.05], stance: 0.5, reach: 0.15, lift: 0.07, hz: 7 },   // 小またの早歩き
  bound: { offs: [0, 0.06, 0.48, 0.55], stance: 0.32, reach: 0.30, lift: 0.15, hz: 5 },   // 後ろ足 2 本でけって跳ぶ走り
});
const DEPTH = 0.5;   // 奥へ 1 進むと、画面ではこれだけ上がる
const wrap = a => a - 2 * PI * Math.round(a / (2 * PI));
const steer = (pig, to, rate, dt) => { const d = wrap(to - pig.h), w = clamp(d * 9, -rate, rate); pig.h += w * dt; return [d, w]; };
/** 向いているほうへ、速さ v で進む。足の運びは速さに合わせる */
const advance = (p, pig, v, kind, dt) => {
  const r = Math.sqrt(v / (speed(GAIT[kind]) * pig.body.size));
  pig.x += cos(pig.h) * v * dt; pig.up -= sin(pig.h) * v * DEPTH * dt; pig.v = v; pig.gaitKind = kind; pig.rate = r; p.gait = min(1.15, r);
};
const hunch = (p, a = 1) => { p.stretch -= 0.075 * a; p.hipPitch += 0.10 * a; p.chestY -= 0.02 * a; p.low += 0.02 * a; };   // 背中を丸める
/** 頭の向き。すばやく変えて、しばらく止める。たいていは小さく、たまに大きく */
const glance = (wide = 0.35, hold = 1) => { let next = rnd(0.2, 0.5), yaw = 0, nod = 0.02, tilt = 0; return (p, t) => {
  if (t >= next) { next = t + rnd(0.45, 1.7) * hold; const big = random() < 0.2 ? 1.9 : 1; yaw = random() < 0.3 ? 0 : rnd(-wide, wide) * big; nod = rnd(-0.12, 0.12); tilt = random() < 0.2 ? rnd(-0.16, 0.16) : 0; }
  p.yaw = yaw; p.nod = nod; p.tilt = tilt;
}; };
const alert = (a, b) => { const look = glance(); return { d: rnd(a, b), k: 17, f(p, t) { look(p, t); hunch(p); p.tail = 0.05; } }; };   // 座って、ようすを見る
const whirl = to => ({ k: 18, f(p, t, dt, pig) {   // その場で向きを変える
  this.goal ??= typeof to === "function" ? to(pig) : to; const [d, w] = steer(pig, this.goal, 8, dt);
  p.gait = clamp(abs(w) * 0.2, 0, 0.8); pig.gaitKind = "scurry"; p.yaw = clamp(d * 0.8, -0.6, 0.6); p.wag = clamp(d * 0.4, -0.5, 0.5); hunch(p, 0.6);
  return abs(d) < 0.08 || t > 1.5;
} });
const DASH = 4.6;   // 走る速さ
const scamper = to => { let v = 0; const bend = rnd(-0.5, 0.5), beat = rnd(2, 4); return { k: 24, f(p, t, dt, pig) {   // 曲がりながら走る。向きは体ごと流れるように変わり、着く前に速さを落とす
  const dx = to.x - pig.x, du = (to.up - pig.up) / DEPTH, left = Math.hypot(dx, du);
  const [d, w] = steer(pig, atan2(-du, dx) + bend * sin(t * beat) * clamp(left - 0.8), 10, dt), want = DASH * clamp(left / 0.9, 0.22, 1) * clamp(cos(d), 0.2, 1);
  v += (want - v) * (1 - exp(-dt * (want > v ? 11 : 18))); advance(p, pig, v, "bound", dt);
  const fast = v / DASH; p.yaw = clamp(d * 0.7, -0.6, 0.6); p.roll = clamp(w * 0.025, -0.2, 0.2) * fast; p.wag = clamp(-w * 0.07, -0.6, 0.6); p.tail = 0.28 * fast; p.nod = 0.08 * fast; p.stretch = 0.05 * fast; p.low = 0.05 * fast;
  return left < 0.12 || left < 0.6 && cos(d) < 0 || t > 5;
} }; };
/** 地面をかぎながら、数歩ずつ移る */
const forage = (a, b) => { let next = 0, on = true, v = 0, goal = 0, to = null, yaw = 0, up = 0; return { d: rnd(a, b), k: 15, f(p, t, dt, pig) {
  if (t >= next) {
    on = !on; next = t + (on ? rnd(0.2, 0.75) : rnd(0.25, 1.2)); yaw = rnd(-0.3, 0.3); up = !on && random() < 0.35 ? 1 : 0; goal = rnd(0.6, 1.7);   // 止まったときは、たまに顔を上げる
    if (!(abs(pig.aim - pig.up) > 0.3) || pig.aim > pig.top) pig.aim = rnd(0, pig.top);
    let s = cos(pig.h) >= 0 ? 1 : -1; if (pig.x > pig.right - 0.5) s = -1; else if (pig.x < pig.left + 0.5) s = 1; else if (random() < 0.15) s = -s;
    const e = rnd(-0.25, 0.45) - clamp((pig.aim - pig.up) * 0.4, -0.6, 0.6); to = s > 0 ? e : PI - e;
  }
  const want = on ? goal : 0; v += (want - v) * (1 - exp(-dt * 14)); let d = 0; if (v > 0.05) { [d] = steer(pig, to, 5, dt); advance(p, pig, v, "scurry", dt); }
  hunch(p, on ? 0.3 : 1); p.yaw = on ? clamp(d * 0.6, -0.5, 0.5) : yaw + 0.07 * sin(t * 5); p.tail = 0.04; p.wag = -p.yaw * 0.4;
  if (up) { p.nod = 0.06; return; }
  p.nod = -0.42 + 0.05 * sin(t * 9) + 0.04 * sin(t * 5.3); p.pitch = -0.05; p.low += 0.01;
} }; };
/** 行き先を決める。高さは、画面全体から決めた pig.aim に少しずつ近づく */
const spot = (pig, from, a, b) => {
  const mid = (pig.left + pig.right) / 2; let right = random() < (from.x < mid ? 0.72 : 0.28); const dist = rnd(a, b);
  if (right && from.x + dist > pig.right + 0.5) right = false; else if (!right && from.x - dist < pig.left - 0.5) right = true;
  const x = clamp(from.x + (right ? dist : -dist), pig.left, pig.right), reach = abs(x - from.x) * rnd(0.3, 0.7);
  if (!(abs(pig.aim - from.up) > 0.3) || pig.aim > pig.top) pig.aim = rnd(0, pig.top);
  return { x, up: clamp(from.up + clamp(pig.aim - from.up, -reach, reach), 0, pig.top) };
};
/** 走っては止まる、を n 回。止まる長さはまちまちで、止まらずに次へ向かうこともある */
const dart = (pig, n, a = 1.4, b = 4.2) => {
  const all = []; let from = pig;
  for (; n; n--) { const to = spot(pig, from, a, b); all.push(scamper(to)); if (n < 2 || random() < 0.7) all.push(random() < 0.4 ? forage(0.8, 2) : alert(0.25, 1.3)); from = to; }
  return all;
};
const perk = (a, b) => { const look = glance(0.5, 0.8); return { d: rnd(a, b), k: 15, f(p, t) {   // 伸び上がって、あたりを見る
  look(p, t); p.stand = smooth(0, 0.22, t) * smooth(this.d, this.d - 0.25, t) * (0.94 + 0.03 * sin(t * 4)); p.paw = 0.28 * p.stand; p.tail = 0.10;
} }; };
const hop = (high, twist, flip) => ({ d: 0.56, k: 40, f(p, t, dt, pig) {   // ぴょんと跳ねる。flip なら空中で反対を向く
  const up = 0.11, air = 0.33, s = clamp((t - up) / air);
  if (t < up) { p.squash = 0.18 * smooth(0, up, t); p.low = 0.03; this.from = pig.h; return; }
  if (s < 1) {
    pig.y = high * 4 * s * (1 - s); pig.twist = flip ? 0 : twist * sin(PI * s); if (flip) pig.h = this.from + flip * smooth(0, 1, s);
    p.pitch = 0.45 * sin(2 * PI * s); p.hipPitch = -0.4 * sin(PI * s); p.roll = twist * 0.3 * sin(PI * s); p.squash = -0.10; pig.kick = sin(PI * s); p.tail = 0.6 * sin(PI * s); p.wag = twist * sin(PI * s); return;
  }
  if (!this.down) { this.down = true; pig.y = pig.twist = pig.kick = 0; pig.event("land"); }
  p.squash = 0.18 * smooth(0.12, 0, t - up - air);
} });
const wash = () => ({ d: rnd(2.2, 4), k: 24, f(p, t) {   // 座って、両手で顔を洗う。1 秒ほどこすって、ひと休み
  const a = smooth(0, 0.25, t) * smooth(this.d, this.d - 0.25, t), on = smooth(0, 0.1, t % 1.5) * smooth(1.15, 1.05, t % 1.5), w = t * 2 * PI * 5;
  p.stand = 0.55 * a; p.paw = a * (0.84 + on * 0.14 * sin(w)); p.nod = a * (-0.28 + on * 0.13 * sin(w)); p.tilt = a * on * 0.13 * sin(t * 4); p.eye = 1 - 0.85 * on; hunch(p, a);
} });
/** 食べる。地面から 1 つ取って、丸く座り、両手で持ってかじる。n 回くり返す */
const nibble = (kind, n) => { const lead = 0.7, beat = kind === "pellet" ? 2.9 : 2.4; let took = 0; return { d: lead + n * beat, k: 18, f(p, t, dt, pig) {
  if (!this.food) { const s = cos(pig.h) >= 0 ? 1 : -1, z = pig.body.size; this.food = { pig, kind, n, left: n, t: 0, size: z * 1.1, x: pig.x + s * 1.12 * z, z: pig.z + 0.06 * z, s, gone: 0 }; pig.world.foods.push(this.food); }
  p.tail = 0.03; hunch(p); if (t < lead) { p.nod = -0.22; pig.snack = null; return; }
  const i = min(n - 1, floor((t - lead) / beat)), q = t - lead - i * beat;
  if (q < 0.34) { p.nod = -0.62; p.pitch = -0.10; p.stretch = 0.10; return; }   // 首を伸ばして取る
  if (took <= i) { took = i + 1; this.food.left--; pig.snack = { kind, size: 1 }; }
  const w = t * 2 * PI * 7.5, on = q % 1.1 > 0.85 ? 0 : 1;
  p.stand = 0.46; p.paw = 0.80; p.nod = -0.26 + on * 0.022 * sin(w); p.jaw = on * 0.012 * sin(w); p.mouth = on * (0.5 + 0.5 * sin(w)); p.yaw = q > beat * 0.55 ? 0.10 : -0.05;
  if (pig.snack) { pig.snack.size = 1 - smooth(0.5, beat - 0.15, q); if (pig.snack.size < 0.05) pig.snack = null; }
  if (t + dt * 2 >= this.d) { pig.snack = null; this.food.left = 0; }
} }; };
const bathe = () => { const n = pick([2, 2, 3]), way = pick([-1, 1]), one = 0.8; return { d: 0.6 + n * one + 0.5, k: 20, f(p, t, dt, pig) {   // 砂浴び。地面をかいて、くるっと転がり、ぶるぶるっと払う
  const s = t - 0.6, end = n * one, z = pig.body.size, puff = (c, v) => { for (let i = 0; i < c; i++) pig.world.dust.push({ x: pig.x + rnd(-0.6, 0.6) * z, y: 0.04, z: pig.z + rnd(-0.1, 0.45) * z, vx: rnd(-v, v) * z, vy: rnd(0.4, 1.5) * 0.7, vz: rnd(-0.3, 0.5) * z, t: rnd(0, 0.2), s: rnd(0.013, 0.028) }); };
  if (s < 0) { p.nod = -0.5; p.pitch = -0.08; p.gait = 0.5; pig.gaitKind = "scurry"; if (random() < dt * 20) puff(1, 0.8); return; }
  if (s < end) { pig.spinX = way * 2 * PI * smooth(0, 1, s / one % 1); pig.kick = 0.55 + 0.35 * sin(t * 20); p.squash = 0.10; p.eye = 0.2; p.tail = 0.1; p.wag = 0.4 * sin(t * 9); if (random() < dt * 40) puff(1, 1.6); return; }
  pig.spinX = 0; pig.kick = 0; const w = t * 2 * PI * 8; p.roll = 0.18 * sin(w); p.tilt = 0.20 * sin(w + 1); p.wag = 0.4 * sin(w); p.eye = 0; if (random() < dt * 30) puff(1, 1.4);
} }; };
const flick = () => { const look = glance(); return { d: rnd(1.2, 2.2), k: 18, f(p, t) { look(p, t); hunch(p); const a = smooth(0, 0.2, t) * smooth(this.d, this.d - 0.3, t); p.tail = 0.55 * a; p.wag = 0.5 * a * sin(t * 2 * PI * 2.6); } }; };   // しっぽを上げて振る
const nap = d => ({ d, k: 4, sleeping: true, f(p, t, dt, pig) {   // 丸まって寝る
  hunch(p, 1.2); p.low = 0.05; p.eye = 0; p.nod = -0.55; p.yaw = 0.30; p.squash = 0.10 + 0.03 * sin(t * 2 * PI / 1.7); p.wag = 0.9; p.tail = -0.02;
  if (t > 0.9 && t > (this.z || 0)) { this.z = t + 1.2; pig.world.zs.push({ pig, t: 0, s: rnd(-0.1, 0.1) }); }
} });
const side = p => { const a = rnd(0.15, 0.85); return cos(p.h) >= 0 ? a : PI - a; };   // 止まる向き
const DEGU = {   // 名前がモルモットと同じものは、ボタンなどから同じように呼べる
  stop: p => [whirl(side), alert(1.5, 4)],
  walk: p => [forage(3, 8)],
  run: p => dart(p, pick([1, 2, 2, 3, 4])),
  spin: p => { const h = p.h, n = pick([1, 2]), w = pick([-1, 1]), d = 0.15 + 0.48 * n; return [{ d, k: 22, f(q, t, dt, pig) { const e = smooth(0, d, t); pig.h = h + w * 2 * PI * n * e; q.gait = 0.9 * sin(PI * t / d); pig.gaitKind = "scurry"; q.yaw = 0.5 * w * sin(PI * t / d); q.roll = 0.12 * w * sin(PI * t / d); q.wag = -0.7 * w * sin(PI * t / d); if (t + dt >= d) pig.h = h; } }, alert(0.5, 1.2)]; },
  jump: p => { const all = []; for (let i = pick([1, 1, 2, 2, 3]); i; i--) { const flip = random() < 0.35 ? pick([-PI, PI]) : 0; all.push(hop(rnd(0.35, 0.85), pick([-1, 1]) * rnd(0.2, 0.6), flip)); } return [...all, alert(0.4, 1), ...(random() < 0.5 ? dart(p, 1) : [])]; },
  poop: p => [whirl(inward), { d: 0.7, k: 14, f(q, t, dt, pig) { q.hipPitch = 0.16; q.tail = 0.45; if (!this.out && t > 0.4) { this.out = true; pig.drop(); } } }, forage(1.5, 3)],
  grass: p => [whirl(inward), nibble("grass", pick([2, 3, 4])), alert(0.5, 1.2)],
  pellet: p => [whirl(inward), nibble("pellet", pick([1, 2, 3])), alert(0.5, 1.2)],
  stand: p => [whirl(side), perk(1.4, 3.2), random() < 0.4 ? forage(1, 2.5) : alert(0.4, 1.2)],
  wash: p => [whirl(side), wash(), alert(0.4, 1)],
  bathe: p => [whirl(facing), bathe(), alert(0.4, 1), ...(random() < 0.5 ? [wash()] : [])],
  tail: p => [whirl(side), flick()],
  sleep: p => [whirl(facing), wash(), nap(rnd(10, 20))],
};
DEGU.mikan = DEGU.pellet; DEGU.yawn = DEGU.wash; DEGU.chew = DEGU.pellet;   // 糖分はデグーの体に悪いので、みかんのかわりにペレット
const DEGU_IDLE = { stop: 17, walk: 30, run: 20, stand: 10, wash: 8, grass: 8, pellet: 6, jump: 3, spin: 1, tail: 3, bathe: 3, poop: 4, sleep: 2 };
const DEGU_TAP = { run: 5, jump: 5, stand: 2, spin: 2, wash: 1.5, bathe: 2, tail: 1.5, pellet: 1.5, grass: 1 };

class Degu extends Pig {
  get kind() { return "degu"; }
  get moves() { return DEGU; }
  get idle() { return DEGU_IDLE; }
  get taps() { return DEGU_TAP; }
  get body() { return BODY.degu; }
  get lying() { return 0.20; }
  clear() { super.clear(); this.spinX = 0; }
  startle() { return [hop(0.7, 0.4, 0), ...dart(this, 2)]; }   // 起こされると、跳んで逃げる
  step(dt) {
    const was = this.v || 0, n = this.nose = this.nose || [0, 0]; this.v = 0; super.step(dt);
    for (let i = 0; i < 3; i++) { n[1] += (-n[0] * 420 - n[1] * 19) * dt / 3; n[0] += n[1] * dt / 3; } n[1] += (this.v - was) * 0.75;   // 走りだすと前が浮き、止まると前へ沈んで戻る
    const a = 1 - exp(-dt * 9), p = this.p; this.tails = this.tails || [0, 0, 0, 0]; let up = p.tail, side = p.wag;   // しっぽは、根元から先へ遅れてついていく
    this.tails = this.tails.map((v, i) => { const now = [v[0] || 0, v[1] || 0], k = 1 - exp(-dt * (26 - i * 5)); now[0] += (up - now[0]) * k; now[1] += (side - now[1]) * k; up = now[0]; side = now[1]; return now; });
  }
  draw(paint) {
    const p = this.p, G = GAIT[this.gaitKind], w = 2 * PI * this.phase, run = this.gaitKind === "bound" || this.gaitKind === "run" ? p.gait : 0, walk = run ? 0 : p.gait, sq = p.squash, k = this.kick;
    const breath = 0.006 * sin(this.age * 2 * PI * 2.2), bob = run * 0.15 * max(0, sin(w - 0.7)) + walk * 0.015 * sin(2 * w), lift = 0.05 * walk + 0.09 * run, stand = p.stand;
    const z = this.body.size, base = chain(T(this.x, this.y + bob * z, this.z), RY(-(this.h + this.twist)), S(z, z, z), around(0, 0.48, 0, RX(p.roll + (this.spinX || 0) + walk * 0.03 * sin(w))), around(-0.1, 0.5, 0, RZ(p.pitch + clamp(this.nose ? this.nose[0] : 0, -0.2, 0.2) + run * 0.10 * sin(w + 1.2))), S(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5));
    const stretch = p.stretch + run * 0.11 * sin(w - 0.5);
    const hip = chain(base, T(-stretch, p.hipY + lift - p.low, 0), around(-0.45, 0.12, 0, RZ(stand * 0.28)), around(-0.35, 0.45, 0, RZ(p.hipPitch + run * 0.34 * sin(w + 0.4))));
    const chest = chain(base, T(stretch, p.chestY + lift - p.low + breath, 0), around(-0.45, 0.22, 0, RZ(stand * 0.92)), around(0, 0.55, 0, mul(RZ(-run * 0.22 * sin(w + 0.2)), RY(-p.yaw * 0.18))));
    const sniff = p.eye > 0.5 ? 0.010 * sin(this.age * 41) * (sin(this.age * 2.3) > -0.3 ? 1 : 0) : 0;   // 鼻をひくひく
    const skull = chain(chest, around(0.30, 0.76, 0, chain(RY(-p.yaw * 0.85), RZ(p.nod - stand * 0.72 + run * 0.10 * sin(w) + sniff), RX(p.tilt)))), jaw = mul(skull, T(0, -0.018 * p.mouth, p.jaw));
    const legs = DEGU_LEGS.map(([lx, lz], i) => {
      const [fx, fy] = foot(this.phase + G.offs[i], G.stance, G.reach, G.lift), back = i < 2, g = p.gait, dx = fx * g + (back ? -0.20 * k : 0.10 * k), dy = fy * g + (back ? 0.06 : 0.04) * k;
      if (back) return chain(base, T(dx, dy, 0), around(lx, 0.06, lz, RZ(-clamp(-dx, 0, 0.5) * 2.0)));
      // 前足: 立つほど胸についていき、paw で口もとへ上げる（内側へ寄せる）
      const on = clamp(max(stand, p.paw) * 3), free = chain(chest, around(lx, 0.42, lz, chain(RY(lz > 0 ? 0.55 * p.paw : -0.55 * p.paw), RZ(p.paw * 1.50 + stand * 0.15)))), ground = chain(base, T(dx, dy, 0), around(lx, 0.42, lz, RZ(-dx * 0.5)));
      return ground.map((v, n) => v + (free[n] - v) * on);
    });
    const [tx, ty, len] = root.DeguModel.tail, tail = []; let at = hip;
    (this.tails || [[0, 0], [0, 0], [0, 0], [0, 0]]).forEach(([up, side], i) => {
      const wave = 0.05 * sin(this.age * 3.1 - i * 0.9) * (1 + 2 * run), curl = [0.5, 0.35, 0.25, 0.2][i];
      at = chain(at, around(tx - len * i / 4, ty, 0, mul(RY(side * 0.55 + wave), RZ(-(up * curl * 1.7 + (i ? 0.07 : -0.02)) + (i ? 0 : stand * 0.30 + p.hipPitch))))); tail.push(at);
    });
    paint.skin("degu", [hip, chest, skull, jaw, ...legs, ...tail], this.c, 1 - min(p.eye, this.blink < 0 ? 0 : 1));
    if (this.snack) {   // 両手で持っている食べ物
      const z = this.snack.size, hold = chain(skull, T(0.90, 0.53, 0));
      if (this.snack.kind === "grass") for (const [a, l] of [[-0.35, 0.34], [0.1, 0.26]]) paint.dot(chain(hold, RY(0.5), RZ(a), T(l * z * 0.6, 0, 0)), [l * z + 0.02, 0.013, 0.018], GREEN[l > 0.3 ? 0 : 1]);
      else paint.dot(chain(hold, RY(PI / 2)), [0.11 * z + 0.015, 0.055, 0.055], PELLET);
    }
  }
}
// ---- カエルとヤモリの、共通の動き ----
/** 目的地まで進む。o: top=速さ、kind=足の運び、bend=曲がりぐあい、rate=向きを変える速さ */
const travel = (to, o) => { let v = 0; const bend = rnd(-o.bend, o.bend), beat = rnd(0.8, 1.8); return { k: 12, f(p, t, dt, pig) {
  const dx = to.x - pig.x, du = (to.up - pig.up) / DEPTH, left = Math.hypot(dx, du);
  const [d] = steer(pig, atan2(-du, dx) + bend * sin(t * beat) * clamp(left - 0.6), o.rate, dt), want = o.top * clamp(left / 0.5, 0.3, 1) * clamp(cos(d), 0.15, 1);
  v += (want - v) * (1 - exp(-dt * 6)); advance(p, pig, v, o.kind, dt); p.yaw = clamp(d * 0.8, -0.6, 0.6); p.wag = clamp(-d * 0.6, -0.5, 0.5);
  return left < 0.12 || left < 0.5 && cos(d) < 0 || t > 14;
} }; };
const swivel = (to, rate, kind) => ({ k: 12, f(p, t, dt, pig) {   // その場で向きを変える
  this.goal ??= typeof to === "function" ? to(pig) : to; const [d, w] = steer(pig, this.goal, rate, dt);
  p.gait = clamp(abs(w) * 0.6, 0, 0.9); pig.gaitKind = kind; p.yaw = clamp(d * 0.8, -0.6, 0.6); p.wag = clamp(d * 0.5, -0.5, 0.5);
  return abs(d) < 0.08 || t > 4;
} });
const ahead = (pig, far) => { const s = cos(pig.h) >= 0 ? 1 : -1, z = pig.body.size, food = { pig, kind: "worm", n: 1, left: 1, t: 0, size: 0.75, x: pig.x + s * far, z: pig.z + 0.05 * z, s, gone: 0 }; pig.world.foods.push(food); return food; };

// ---- ベルツノガエル。ほとんど動かず、のどをひくひくさせて待つ。動くときは、ぼてっと跳ぶ。食べるときだけ速い ----
const FROG_LEGS = [[-0.62, 0.42], [-0.62, -0.42], [0.62, 0.46], [0.62, -0.46]];
Object.assign(GAIT, { shuffle: { offs: [0, 0.5, 0.5, 0], stance: 0.6, reach: 0.10, lift: 0.05, hz: 2.2 } });
const sit = (a, b) => { let next = rnd(0.5, 1.5), yaw = 0; return { d: rnd(a, b), k: 8, f(p, t) { if (t > next) { next = t + rnd(1.5, 4); yaw = random() < 0.4 ? 0 : rnd(-0.5, 0.5); } p.yaw = yaw; } }; };
const leap = (dist, high, flip = 0) => ({ d: 0.72, k: 34, f(p, t, dt, pig) {   // しゃがんで、どすんと跳ぶ
  const up = 0.20, air = 0.30, s = clamp((t - up) / air);
  if (t < up) { p.squash = 0.16 * smooth(0, up, t); p.pitch = 0.10 * smooth(0, up, t); this.from = pig.h; return; }
  if (s < 1) {
    pig.y = high * 4 * s * (1 - s); pig.kick = smooth(0, 0.15, s) * smooth(1, 0.6, s); p.pitch = 0.42 * cos(PI * s); p.squash = -0.10; if (flip) pig.h = this.from + flip * smooth(0, 1, s);
    const v = dist / air * dt; pig.x += cos(pig.h) * v; pig.up -= sin(pig.h) * v * DEPTH; return;
  }
  if (!this.down) { this.down = true; pig.y = pig.kick = 0; pig.event("land"); }
  const q = t - up - air; p.squash = 0.26 * exp(-q * 12) * cos(q * 30); p.eye = q < 0.12 ? 0 : 1;   // 着地で、ぽよんとつぶれる
} });
const hops = (pig, n) => { const to = spot(pig, pig, 1, 4); return [{ k: 12, f(p, t, dt, me) { this.goal ??= atan2(-(to.up - me.up) / DEPTH, to.x - me.x); const [d, w] = steer(me, this.goal, 3, dt); p.gait = clamp(abs(w) * 0.5, 0, 0.8); me.gaitKind = "shuffle"; return abs(d) < 0.08 || t > 4; } },
  ...Array.from({ length: n }, () => [leap(rnd(0.35, 0.8), rnd(0.18, 0.34)), sit(0.1, 0.9)]).flat()]; };
const croak = () => { const n = pick([2, 3, 4]); return { d: n * 0.62 + 0.3, k: 22, f(p, t) { const q = t % 0.62, on = t < n * 0.62 ? smooth(0, 0.10, q) * smooth(0.42, 0.24, q) : 0; p.puff = on; p.fat = 0.35 * on; p.nod = 0.10 + 0.08 * on; p.pitch = 0.05; } }; };
const puffUp = () => ({ d: rnd(1.8, 3), k: 9, f(p, t) { const a = smooth(0, 0.5, t) * smooth(this.d, this.d - 0.5, t); p.fat = a * (0.9 + 0.1 * sin(t * 9)); p.pitch = 0.06 * a; p.puff = 0.3 * a; } });   // 怒って、ぷくーっとふくらむ
const gape = () => ({ d: 1.9, k: 10, f(p, t) { const a = smooth(0.2, 0.7, t) * smooth(1.6, 1.25, t); p.mouth = a; p.nod = 0.15 * a; p.eye = 1 - smooth(0.4, 0.6, t) * smooth(1.6, 1.4, t); } });   // 大あくび
const snap = () => ({ d: 3.4, k: 34, f(p, t, dt, pig) {   // 虫をじっと見て、パクッ。飲みこむときに目をつぶる
  this.food ??= ahead(pig, 1.45 * pig.body.size); const q = t - this.wait; this.wait ??= rnd(0.9, 1.7); this.d = this.wait + 2.4;
  if (!(q > 0)) { p.nod = -0.12; p.pitch = -0.03; p.puff = 0.1; return; }
  if (q < 0.30) { const a = smooth(0, 0.09, q) * smooth(0.30, 0.20, q); p.stretch = 0.42 * a; p.mouth = smooth(0, 0.06, q) * smooth(0.26, 0.17, q); p.pitch = -0.10 * a; if (q > 0.14 && !this.got) { this.got = true; this.food.left = 0; this.food.gone = 9; pig.snack = { kind: "worm", size: 1 }; } return; }
  const g = q - 0.5; if (pig.snack) { pig.snack.size = 1 - smooth(0.2, 1.1, g); if (pig.snack.size < 0.05) pig.snack = null; }
  const gulp = g > 0 && g < 1.5 ? max(0, sin(g * 2 * PI * 1.35)) : 0; p.eye = gulp > 0.35 ? 0 : 1; p.nod = -0.06 * gulp; p.puff = 0.35 * gulp; p.mouth = pig.snack ? 0.10 * gulp : 0;
} });
const wriggle = () => ({ d: rnd(1.8, 2.8), k: 16, f(p, t, dt, pig) {   // おしりを振って、砂にもぐろうとする
  const a = smooth(0, 0.3, t) * smooth(this.d, this.d - 0.4, t), w = t * 2 * PI * 2.2, z = pig.body.size; p.gait = a; pig.gaitKind = "shuffle"; pig.rate = 1.6; pig.twist = 0.16 * a * sin(w); p.roll = 0.07 * a * sin(w); p.squash = 0.12 * a;
  if (random() < dt * 26 * a) pig.world.dust.push({ x: pig.x - cos(pig.h) * 0.3 + rnd(-0.3, 0.3), y: 0.04, z: pig.z + rnd(0, 0.4) * z, vx: rnd(-1, 1) * z, vy: rnd(0.4, 1), vz: rnd(-0.2, 0.4), t: rnd(0, 0.2), s: rnd(0.014, 0.03) }); if (t + dt >= this.d) pig.twist = 0;
} });
const doze = d => ({ d, k: 3, sleeping: true, f(p, t, dt, pig) {
  p.eye = 0; p.nod = -0.10; p.squash = 0.12 + 0.03 * sin(t * 2 * PI / 2.6); p.low = 0.02; if (t > 1.2 && t > (this.z || 0)) { this.z = t + 1.6; pig.world.zs.push({ pig, t: 0, s: rnd(-0.1, 0.1) }); }
} });
const toFront = rate => swivel(p => { const a = rnd(0.35, 1.0); return cos(p.h) >= 0 ? a : PI - a; }, rate, "shuffle"), toSide = (rate, kind) => swivel(inward, rate, kind);
const FROG = {
  stop: p => [toFront(2.2), sit(4, 9)],
  walk: p => [travel(spot(p, p, 0.5, 1.6), { top: 0.42, kind: "shuffle", bend: 0.2, rate: 1.8 }), sit(0.6, 2)],
  run: p => hops(p, pick([2, 3, 4, 5])),
  jump: p => [leap(0.1, rnd(0.45, 0.7), random() < 0.4 ? pick([-1, 1]) * PI / 2 : 0), sit(0.5, 1.2)],
  spin: p => { const h = p.h, w = pick([-1, 1]); return [{ d: 2.4, k: 12, f(q, t, dt, pig) { pig.h = h + w * 2 * PI * smooth(0, 2.4, t); q.gait = 0.9; pig.gaitKind = "shuffle"; pig.rate = 1.6; if (t + dt >= 2.4) pig.h = h; } }, sit(0.5, 1)]; },
  chew: p => [toFront(2.2), croak(), sit(0.5, 1.5), ...(random() < 0.4 ? [croak(), sit(0.5, 1)] : [])],
  stand: p => [toFront(2.2), puffUp(), sit(0.6, 1.5)],
  yawn: p => [toFront(2.2), gape(), sit(0.6, 1.5)],
  grass: p => [toSide(2.6, "shuffle"), ...Array.from({ length: pick([1, 1, 2]) }, snap), sit(0.8, 2)],
  bathe: p => [wriggle(), sit(1, 3)],
  poop: p => [toSide(2.6, "shuffle"), { d: 1.1, k: 10, f(q, t, dt, pig) { q.pitch = -0.08; q.squash = 0.06; if (!this.out && t > 0.7) { this.out = true; pig.drop(); } } }, sit(0.8, 1.6)],
  sleep: p => [toFront(2.2), gape(), doze(rnd(16, 32))],
};
FROG.mikan = FROG.pellet = FROG.grass; FROG.wash = FROG.chew; FROG.tail = FROG.stand;
const FROG_IDLE = { stop: 34, walk: 13, run: 14, jump: 2, spin: 1, chew: 12, stand: 4, yawn: 3, grass: 10, bathe: 4, poop: 3, sleep: 5 };
const FROG_TAP = { run: 3, jump: 4, chew: 4, stand: 4, yawn: 2, grass: 3, bathe: 1.5, spin: 1 };

class Frog extends Pig {
  get kind() { return "frog"; }
  get moves() { return FROG; }
  get idle() { return FROG_IDLE; }
  get taps() { return FROG_TAP; }
  get body() { return BODY.frog; }
  get lying() { return 0.08; }
  startle() { return [leap(0.2, 0.4), puffUp()]; }
  draw(paint) {
    const p = this.p, G = GAIT[this.gaitKind], w = 2 * PI * this.phase, g = p.gait, k = this.kick, z = this.body.size, sq = p.squash, m = p.mouth, b = 0.012 * sin(this.age * 2 * PI * 0.55), fat = 1 + 0.16 * p.fat;
    const base = chain(T(this.x, this.y, this.z), RY(-(this.h + this.twist)), S(z, z, z), T(0, 0.02 * g - p.low, 0), RX(p.roll + 0.05 * g * sin(w)), around(-0.3, 0.1, 0, RZ(p.pitch)), S((1 + sq * 0.5) * (1 + 0.06 * p.fat), (1 - sq) * fat + b, (1 + sq * 0.5) * fat + b));
    const hip = chain(base, T(-0.04 * p.stretch, 0, 0), around(0, 0.3, 0, RY(0.05 * g * sin(w)))), chest = chain(base, T(p.stretch * 0.6, 0.02 * p.stretch, 0), around(0, 0.3, 0, RY(-0.05 * g * sin(w) - p.yaw * 0.10)));
    const skull = chain(chest, T(p.stretch * 0.25, 0, 0), mul(around(0.25, 0.50, 0, chain(RY(-p.yaw * 0.22), RZ(p.nod * 0.6), RX(p.tilt * 0.5))), around(0.50, 0.43, 0, RZ(0.62 * m))));
    const throat = 1 + 0.028 * sin(this.age * 2 * PI * 2.4) * (p.puff > 0.05 ? 0 : 1) + 0.34 * p.puff;   // いつも、のどをひくひくさせている
    const jaw = chain(chest, T(p.stretch * 0.25, 0, 0), around(0.25, 0.50, 0, mul(RY(-p.yaw * 0.22), RZ(p.nod * 0.6))), around(0.50, 0.43, 0, RZ(-0.22 * m)), around(0.75, 0.49, 0, S(1 + (throat - 1) * 0.5, throat, 1 + (throat - 1) * 0.6)));
    const legs = FROG_LEGS.map(([lx, lz], i) => {
      const [fx, fy] = foot(this.phase + G.offs[i], G.stance, G.reach, G.lift), back = i < 2, a = back ? -1 : 1;
      return chain(back ? hip : chest, T(fx * g + (back ? -0.26 * k : 0.05 * k), fy * g - (back ? 0.04 : 0.07) * k, 0), around(lx, 0.15, lz, RZ(back ? 0.45 * k : a * -0.2 * k)));
    });
    paint.skin("frog", [hip, chest, skull, jaw, ...legs], this.c, 1 - min(p.eye, this.blink < 0 ? 0 : 1));
    if (m > 0.05) {   // 口の中と舌
      const at = chain(chest, T(p.stretch * 0.25, 0, 0), around(0.25, 0.5, 0, RY(-p.yaw * 0.22)), T(0.60, 0.455 + 0.035 * m, 0), RZ(0.16 * m)); paint.dot(at, [0.20, 0.13 * m, 0.32], [0.40, 0.11, 0.12]); paint.dot(mul(at, T(0.05, -0.085 * m, 0)), [0.19, 0.05 * m, 0.19], PINK);
    }
    if (this.snack) for (let i = 0; i < 6; i++) { const u = i / 5 * this.snack.size; paint.dot(chain(skull, T(0.86 + 0.05 * sin(u * 3), 0.47 - 0.20 * u, 0.16 + 0.03 * sin(this.age * 14 + i))), [0.035, 0.035, 0.035], WORM); }
  }
}

// ---- ヒョウモントカゲモドキ。体をくねらせて、ゆっくり歩く。獲物の前では、しっぽの先を震わせてから飛びつく。ときどき舌で目や鼻をなめる ----
Object.assign(GAIT, {
  creep: { offs: [0, 0.5, 0.42, 0.92], stance: 0.64, reach: 0.13, lift: 0.05, hz: 1.7 },
  skitter: { offs: [0, 0.5, 0.5, 0], stance: 0.5, reach: 0.15, lift: 0.05, hz: 4.6 },
});
const bask = (a, b) => { let next = rnd(0.4, 1.2), yaw = 0, nod = 0; return { d: rnd(a, b), k: 6, f(p, t) {   // 止まって、ゆっくり見回す
  if (t > next) { next = t + rnd(1.2, 3.2); yaw = random() < 0.3 ? 0 : rnd(-0.75, 0.75); nod = rnd(-0.08, 0.22); } p.yaw = yaw; p.nod = nod; p.wag = 0.12 * sin(t * 0.9); p.low = 0.015;
} }; };
const lick = () => { const way = pick([1, 1, -1]); return { d: 1.7, k: 16, f(p, t) { p.lick = way * max(smooth(0.2, 0.4, t) * smooth(0.75, 0.6, t), smooth(0.9, 1.1, t) * smooth(1.5, 1.3, t)); p.mouth = 0.45 * smooth(0.1, 0.25, t) * smooth(1.6, 1.4, t); p.nod = 0.10; p.eye = 0.45; p.yaw = 0.15; } }; };
const lookUp = () => ({ d: rnd(2, 3.4), k: 7, f(p, t) { const a = smooth(0, 0.5, t) * smooth(this.d, this.d - 0.5, t); p.chestY = 0.06 * a; p.nod = 0.38 * a; p.yaw = 0.5 * sin(t * 1.6) * a; p.tail = 0.1 * a; } });   // 首を伸ばして見上げる
const hunt = () => ({ d: 5.2, k: 18, f(p, t, dt, pig) {   // 身を低くして、しっぽの先を震わせ、飛びつく
  this.food ??= ahead(pig, 1.42); this.wait ??= rnd(1.5, 2.6); this.d = this.wait + 2.6; const q = t - this.wait;
  if (q < 0) { const a = smooth(0.2, 0.8, t); p.low = 0.05 * a; p.nod = -0.16 * a; p.quiver = smooth(0.5, 1.0, t); p.tail = 0.22 * a; p.stretch = -0.03 * a; return; }
  if (q < 0.30) { const a = smooth(0, 0.10, q) * smooth(0.30, 0.20, q); p.stretch = 0.22 * a; p.nod = -0.28 * a; p.mouth = smooth(0, 0.07, q) * smooth(0.26, 0.15, q); p.low = 0.03; const v = 0.16 / 0.3 * dt; pig.x += cos(pig.h) * v; p.gait = 0.5; pig.gaitKind = "skitter"; if (q > 0.13 && !this.got) { this.got = true; this.food.left = 0; this.food.gone = 9; pig.snack = { kind: "worm", size: 1 }; } return; }
  const g = q - 0.4; if (pig.snack) { pig.snack.size = 1 - smooth(0.3, 1.5, g); if (pig.snack.size < 0.05) pig.snack = null; }
  if (g > 0 && g < 1.6) { const c = max(0, sin(g * 2 * PI * 2.2)); p.mouth = 0.45 * c; p.nod = 0.12 + 0.07 * c; p.eye = 0.6; } else p.lick = g > 1.7 ? smooth(1.7, 1.8, g) * smooth(2.1, 2.0, g) : 0;
} });
const lizardYawn = () => ({ d: 2.2, k: 9, f(p, t) { const a = smooth(0.2, 0.9, t) * smooth(1.9, 1.5, t); p.mouth = 1.15 * a; p.nod = 0.30 * a; p.eye = 1 - smooth(0.5, 0.8, t) * smooth(2, 1.7, t); } });
const pounce = () => ({ d: 0.55, k: 34, f(p, t, dt, pig) { const s = clamp((t - 0.15) / 0.24); if (t < 0.15) { p.low = 0.06; return; } if (s < 1) { pig.y = 0.9 * s * (1 - s); pig.kick = sin(PI * s); p.pitch = 0.25 * cos(PI * s); p.stretch = 0.08; p.tail = 0.3; const v = 0.35 / 0.24 * dt; pig.x += cos(pig.h) * v; return; } if (!this.down) { this.down = true; pig.y = pig.kick = 0; pig.event("land"); } p.low = 0.05; } });
const loaf = d => ({ d, k: 2.5, sleeping: true, f(p, t, dt, pig) {   // 平たくなって寝る
  p.low = 0.075; p.eye = 0; p.nod = -0.16; p.yaw = 0.45; p.wag = 0.8; p.squash = 0.04 + 0.02 * sin(t * 2 * PI / 2.8); if (t > 1.5 && t > (this.z || 0)) { this.z = t + 1.7; pig.world.zs.push({ pig, t: 0, s: rnd(-0.1, 0.1) }); }
} });
const CREEP = { top: 0.95, kind: "creep", bend: 0.5, rate: 1.7 }, SKIT = { top: 3.0, kind: "skitter", bend: 0.35, rate: 4.5 }, aside = () => swivel(side, 2, "creep");
const GECKO = {
  stop: p => [aside(), bask(3, 7)],
  walk: p => { const a = spot(p, p, 1.2, 4.5); return [travel(a, CREEP), bask(0.6, 2), ...(random() < 0.5 ? [travel(spot(p, a, 1, 4), CREEP), bask(0.5, 1.5)] : [])]; },
  run: p => { const a = spot(p, p, 1.8, 5); return [travel(a, SKIT), bask(0.5, 1.6), ...(random() < 0.4 ? [travel(spot(p, a, 1.5, 4), SKIT), bask(0.5, 1.5)] : [])]; },
  jump: p => [toSide(3, "creep"), pounce(), bask(0.5, 1.2)],
  spin: p => { const h = p.h, w = pick([-1, 1]); return [{ d: 2.6, k: 10, f(q, t, dt, pig) { pig.h = h + w * 2 * PI * smooth(0, 2.6, t); q.yaw = 0.6 * w; q.wag = 0.7 * w; q.gait = 0.9; pig.gaitKind = "creep"; pig.rate = 1.5; if (t + dt >= 2.6) pig.h = h; } }, bask(0.5, 1)]; },
  wash: p => [aside(), lick(), bask(0.6, 1.6)],
  chew: p => [aside(), lick(), bask(0.4, 1)],
  stand: p => [aside(), lookUp(), bask(0.5, 1.2)],
  yawn: p => [aside(), lizardYawn(), bask(0.5, 1.2)],
  grass: p => [toSide(2.4, "creep"), hunt(), ...(random() < 0.4 ? [lick()] : []), bask(0.6, 1.5)],
  tail: p => [aside(), { d: rnd(1.6, 2.8), k: 9, f(q, t) { const a = smooth(0, 0.4, t) * smooth(this.d, this.d - 0.4, t); q.tail = 0.45 * a; q.wag = 0.7 * a * sin(t * 4.5); } }, bask(0.4, 1)],
  poop: p => [toSide(2.4, "creep"), { d: 1.3, k: 9, f(q, t, dt, pig) { q.tail = 0.55; q.low = 0.02; if (!this.out && t > 0.8) { this.out = true; pig.drop(); } } }, travel(spot(p, p, 0.8, 2), CREEP)],
  sleep: p => [aside(), lizardYawn(), loaf(rnd(16, 32))],
};
GECKO.mikan = GECKO.pellet = GECKO.grass; GECKO.bathe = GECKO.tail;
const GECKO_IDLE = { stop: 22, walk: 36, run: 8, jump: 1, spin: 1, wash: 9, stand: 6, yawn: 3, grass: 9, tail: 4, poop: 3, sleep: 5 };
const GECKO_TAP = { run: 4, jump: 2, wash: 3, stand: 2, yawn: 2, grass: 3, tail: 3 };

class Gecko extends Degu {   // しっぽの遅れと、止まったときの揺れはデグーと同じ
  get kind() { return "gecko"; }
  get moves() { return GECKO; }
  get idle() { return GECKO_IDLE; }
  get taps() { return GECKO_TAP; }
  get body() { return BODY.gecko; }
  get lying() { return 0.12; }
  startle() { return [pounce(), travel(spot(this, this, 1.5, 4), SKIT), bask(0.6, 1.5)]; }
  draw(paint) {
    const M = root.GeckoModel, p = this.p, G = GAIT[this.gaitKind], w = 2 * PI * this.phase, g = min(1, p.gait), k = this.kick, sq = p.squash, m = p.mouth, b = 0.006 * sin(this.age * 2 * PI * 0.6), bend = 0.20 * g * sin(w);   // 歩くと、背骨が左右にくねる
    const base = chain(T(this.x, this.y, this.z), RY(-(this.h + this.twist)), RX(p.roll), around(-0.1, 0.2, 0, RZ(p.pitch + 0.4 * clamp(this.nose ? this.nose[0] : 0, -0.1, 0.1))), S(1 + sq * 0.4, 1 - sq + b, 1 + sq * 0.6 + b));
    const hip = chain(base, T(-p.stretch * 0.5, p.hipY - p.low, 0), around(-0.05, 0.2, 0, RY(bend))), chest = chain(base, T(p.stretch * 0.5, p.chestY - p.low, 0), around(0.15, 0.2, 0, mul(RY(-bend - p.yaw * 0.25), RZ(p.chestY * 1.5))));
    const skull = chain(chest, T(p.stretch * 0.3, 0, 0), around(0.55, 0.30, 0, chain(RY(bend * 1.1 - p.yaw * 0.75), RZ(p.nod), RX(p.tilt)))), jaw = chain(skull, around(0.80, 0.32, 0, RZ(0.25 - 0.60 * m)));
    const upper = [], lower = [];
    M.hip.forEach((h, i) => {
      const [fx, fy] = foot(this.phase + G.offs[i], G.stance, G.reach, G.lift), back = i < 2, s = h[2] > 0 ? 1 : -1, n = M.knee[i], swing = (fx * g / 0.20 + (back ? -0.5 : 0.4) * k + 0.25 * k * sin(this.age * 17 + i * 2)) * s, up = fy * g / 0.22 + 2.2 * p.low + 0.2 * k;
      upper.push(chain(back ? hip : chest, around(h[0], h[1], h[2], mul(RY(swing - (back ? bend : -bend) * 0.8), RX(-s * up))))); lower.push(chain(upper[i], around(n[0], n[1], n[2], mul(RX(s * (up * 0.9 + fy * g * 2)), RY(-swing * 0.5)))));
    });
    const [tx, ty, len] = M.tail, tail = []; let at = hip;
    (this.tails || [[0, 0], [0, 0], [0, 0], [0, 0]]).forEach(([up, wag], i) => {
      const wave = -0.24 * g * sin(w - 0.7 - i * 0.8) + 0.04 * sin(this.age * 1.4 - i * 0.8) + p.quiver * (i > 1 ? 0.30 * sin(this.age * 46 + i) : 0.10 * sin(this.age * 7));
      at = chain(at, around(tx - len * i / 4, ty, 0, mul(RY(wag * 0.42 + wave), RZ(0.05 + (i ? 0 : p.low * 1.2) - up * [0.55, 0.45, 0.35, 0.3][i])))); tail.push(at);
    });
    paint.skin("gecko", [hip, chest, skull, jaw, ...upper, ...tail, ...lower], this.c, 1 - min(p.eye, this.blink < 0 ? 0 : 1));
    const l = p.lick; if (abs(l) > 0.03) for (let i = 0; i < 8; i++) {   // 舌。口の先から、目のほうへ反り返る
      const u = i / 7 * abs(l), s = Math.sign(l), a = u * 1.9; paint.dot(chain(skull, T(0.965 + 0.045 * sin(a) - 0.06 * u * u, 0.305 + 0.085 * u * u, s * (0.015 + 0.115 * u))), [0.020, 0.013, 0.024], PINK);
    }
    if (this.snack) for (let i = 0; i < 7; i++) { const u = (i / 6 - 0.5) * this.snack.size; paint.dot(chain(skull, T(0.955, 0.285 - 0.05 * abs(u), 0.20 * u + 0.012 * sin(this.age * 14 + i))), [0.018, 0.018, 0.018], WORM); }
  }
}
const ANIMAL = { pig: Pig, degu: Degu, frog: Frog, gecko: Gecko }, animal = (world, color) => new ANIMAL[COLORS[color].kind || "pig"](world, color);

// ---- 遊び場 ----
// 景色の絵（dist/scenes）は、canvas の下に敷いておく。ここでは、動物を地面の上だけで遊ばせ、奥ほど小さくし、手前に草や木を立てる
// sky=空の割合（上から）。plants は [名前, 左右（0〜1）, 奥行き（0=手前〜1=地平線）, 大きさ]。名前は tools/paint_scenes.html の PROPS
const FAR = 0.42;   // いちばん奥での大きさ。絵のほうの FAR と同じにする
const SCENES = {
  meadow: { sky: 0.30, air: "butterfly", plants: [["daisies", 0.36, 0.93, 1.3], ["grass2", 0.70, 0.88, 1.4], ["poppies", 0.12, 0.78, 1.4], ["stone", 0.86, 0.74, 1.4], ["grass1", 0.03, 0.62, 1.5], ["lupine", 0.96, 0.56, 1.5], ["daisies", 0.09, 0.43, 1.4], ["grass2", 0.90, 0.40, 1.4], ["stone", 0.06, 0.26, 1.5], ["poppies", 0.95, 0.23, 1.5], ["grass1", 0.01, 0.14, 1.5], ["lupine", 0.07, 0.02, 1.7], ["daisies", 0.93, 0.01, 1.7], ["grass1", 0.22, -0.02, 1.4], ["grass1", 0.76, -0.02, 1.5], ["grass2", 0.50, -0.025, 1.4]] },
  forest: { sky: 0.33, air: "leaf", plants: [["fern", 0.20, 0.92, 1.2], ["mushrooms", 0.66, 0.86, 1.2], ["log", 0.83, 0.66, 1.1], ["fern", 0.03, 0.66, 1.4], ["mushrooms", 0.10, 0.50, 1.3], ["trunk", 1.00, 0.38, 2.3], ["grass2", 0.90, 0.36, 1.4], ["stone", 0.07, 0.30, 1.5], ["trunk", -0.04, 0.12, 2.2], ["mushrooms", 0.91, 0.14, 1.5], ["fern", 0.12, -0.01, 1.5], ["fern", 0.93, -0.02, 1.7], ["grass2", 0.55, -0.025, 1.4]] },
  jungle: { sky: 0.33, air: "bigfly", plants: [["treefern", 0.24, 0.93, 1.3], ["ginger", 0.75, 0.90, 1.3], ["banana", 1.02, 0.72, 1.4], ["ginger", 0.06, 0.64, 1.6], ["root", 0.16, 0.46, 1.1], ["treefern", 0.98, 0.44, 1.5], ["monstera", 0.00, 0.22, 1.5], ["ginger", 0.94, 0.20, 1.6], ["banana", -0.04, 0.02, 1.8], ["monstera", 1.00, -0.01, 1.7], ["treefern", 0.45, -0.045, 1.2]] },
};
const SOLID = { stone: 0.40, log: 0.42, root: 0.42, trunk: 0.24 };   // 通り抜けられない物と、その幅の割合
const any = n => { const v = sin(n * 127.1) * 43758.5; return v - floor(v); };   // n ごとに決まった乱数
/** 空中を舞うもの。場所は時刻だけで決まる */
const AIR = {
  butterfly(paint, w, t, count = 4, size = 1, list = [["#ffffff", "#e8e2c8"], ["#ffd84a", "#f0a024"], ["#8fb8ff", "#4f78d8"], ["#ffb0c8", "#e8709c"]]) {
    for (let i = 0; i < count; i++) {
      const at = t => [w.w * 0.42 * sin(t * 0.29 + i * 2.1) + 0.7 * sin(t * 1.1 + i * 5), w.roof * (0.42 + 0.36 * sin(t * 0.21 + i * 1.7)) + 0.4 * sin(t * 0.9 + i), 1.7 + 0.5 * sin(t * 1.7 + i * 3)];
      const [x, up, y] = at(t), [x2, up2] = at(t + 0.05), h = atan2((up - up2) * 1.5, x2 - x), flap = 0.15 + 1.15 * abs(sin(t * 8 + i * 2)) * (0.35 + 0.65 * smooth(-0.6, 0.2, sin(t * 0.8 + i * 4)));
      const z = w.deep(up); paint.pre = w.shrink(x, z, up); const m = chain(T(x, y, z), RY(-h), RZ(0.25), S(size, size, size)), [a, b] = list[i % list.length].map(hex);
      for (const s of [1, -1]) { const wing = mul(m, RX(-s * flap)); paint.dot(mul(wing, T(0.05, 0, s * 0.20)), [0.15, 0.012, 0.19], a); paint.dot(mul(wing, T(-0.13, 0, s * 0.14)), [0.11, 0.012, 0.13], b); }
      paint.dot(m, [0.15, 0.026, 0.026], [0.12, 0.09, 0.07]);
    }
  },
  bigfly(paint, w, t) { AIR.butterfly(paint, w, t * 0.8, 3, 1.5, [["#2f8fff", "#1450c0"], ["#ff8a3c", "#b03a18"], ["#38c8e8", "#1578a8"]]); },
  leaf(paint, w, t) {
    for (let i = 0; i < 9; i++) {   // ひらひら落ちる葉
      const span = 7 + i * 0.8, n = floor(t / span + i * 0.37), f = t / span + i * 0.37 - n, id = n * 13 + i, up = any(id) * w.roof, z = w.deep(up), s = smooth(0, 0.05, f) * smooth(1, 0.94, f) * 1.5;
      const x = (any(id + 0.5) - 0.5) * w.w + 0.9 * sin(f * 11 + i) + f, y = 9 * (1 - min(1, f / 0.85)) + 0.03; if (s < 0.02) continue;
      const go = f < 0.85 ? 1 : 0, spin = f < 0.85 ? f * 14 : 12; paint.pre = w.shrink(x, z, up);
      paint.dot(chain(T(x, y, z), RY(spin + i), RX(go * 0.9 * sin(f * 23 + i)), RZ(go * 0.6 * sin(f * 17))), [0.14 * s, 0.010, 0.075 * s], hex(["#d98a2e", "#b9a53a", "#c25f28", "#8fa83c"][i % 4]));
    }
    for (let i = 0; i < 16; i++) { const up = any(i) * w.roof, x = (any(i + 9) - 0.5) * w.w + 0.8 * sin(t * 0.3 + i * 2), y = 0.8 + 2.4 * any(i + 20) + 0.5 * sin(t * 0.5 + i), z = w.deep(up); paint.pre = w.shrink(x, z, up); paint.dot(T(x, y, z), [0.045, 0.045, 0.045], [1, 0.97, 0.72], 1, 0.35 + 0.3 * sin(t * 1.3 + i * 4)); }   // 光の粒
  },
};

class World {
  constructor(canvas, { size = 100, auto = true, roam = false, colors = ["cocoa"], onEvent = () => {}, onFrame = () => {}, tilt = 0.24 } = {}) {
    Object.assign(this, { canvas, size, auto, roam, place: "", age: 0, pigs: [], hand: null, foods: [], onEvent, onFrame, tilt, poops: [], zs: [], dust: [], last: 0, spinView: 0 });
    this.paint = new Painter(canvas);
    this.resize();
    this.colors = colors;
    canvas.addEventListener("webglcontextlost", e => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => this.paint.init());
  }
  /** 遊び場の景色の名前（Oro.SCENES）。空なら、ふつうの画面の上を歩く */
  get scene() { return this.place; }
  set scene(name) { this.place = SCENES[name] ? name : ""; this.resize(); if (this.place) this.pigs.forEach(p => { if (p.placed) p.up = min(p.up, this.roof); }); }
  get ground() { return max(0.6, this.hgt * (1 - SCENES[this.place].sky) - 0.35); }   // 地平線の高さ
  deep(up) { return -up / sin(this.tilt); }
  /** その高さ（奥行き）での大きさの割合 */
  far(up) { return this.place ? 1 + (FAR - 1) * clamp(up / this.ground) : 1; }
  shrink(x, z, up) { if (!this.place) return null; const k = this.far(up); return chain(T(x, 0, z), S(k, k, k), T(-x, 0, -z)); }
  /** 草や木の位置と大きさ。動物の大きさの設定には関係なく、景色の絵に合わせる */
  get plants() {
    if (!this.place || !root.OroParts) return [];
    const key = this.place + this.w + "," + this.hgt; if (this.grown && this.grown.key === key) return this.grown;
    const q = this.hgt / 21.9 / 150, list = SCENES[this.place].plants.map(([name, x, t, size], i) => { const up = t * this.ground, [, , w, h] = root.OroParts.at[name], k = max(size * this.far(up) * q, name === "trunk" ? (this.hgt - up) / h * 1.02 : 0); return { name, i, x: this.left + x * this.w, up, w: w * k, h: h * k, solid: (SOLID[name] || 0) * w * k }; });
    list.sort((a, b) => b.up - a.up); list.key = key; return this.grown = list;
  }
  get unit() { return this.size / 2.4; }   // 体の長さ 1 あたりの画面の大きさ
  resize() {
    const c = this.canvas, r = min(3, root.devicePixelRatio || 1), w = max(1, Math.round(c.clientWidth * r)), h = max(1, Math.round(c.clientHeight * r));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.w = c.clientWidth / this.unit; this.hgt = c.clientHeight / this.unit; this.left = -this.w / 2; this.right = this.w / 2;
  }
  act(name) { this.pigs.forEach(p => p.act(name)); }
  /** 1 匹ずつの毛色。数を変えると、増えたり減ったりする */
  get colors() { return this.pigs.map(p => p.color); }
  set colors(list) {
    for (const p of this.pigs.splice(list.length)) { p.clear(); if (this.hand && this.hand.pig === p) this.hand = null; }
    list.forEach((c, i) => { if (!this.pigs[i]) this.pigs.push(animal(this, c)); else if (this.pigs[i].color !== c) {
      const old = this.pigs[i], now = animal(this, c); if (now.kind === old.kind) { old.paint(c); return; }
      old.clear(); if (this.hand && this.hand.pig === old) this.hand = null;   // 種類が変わるときは、同じ所で入れ替わる
      this.pigs[i] = Object.assign(now, { x: old.x, z: old.z, h: old.level(old.h), placed: old.placed });
    } });
  }
  /** 画面上のオロちゃんの四角（canvas の中の位置）。指で触りやすいよう、少し大きめ */
  box(pig) { const k = pig.far, u = this.unit * k, x = (pig.x - this.left) * this.unit, y = this.canvas.clientHeight - (pig.y * k + pig.up + 0.35) * this.unit, B = pig.body, r = max(24, B.wide * u); return { x: x - r, y: y - B.tall * u - 6, w: 2 * r, h: (B.tall + 0.25) * u + 12 }; }
  /** その位置にいるオロちゃん。重なっていれば手前 */
  find(x, y) { return this.pigs.filter(p => { const b = this.box(p); return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; }).sort((a, b) => a.up - b.up)[0]; }
  tap(x, y) { const hit = this.find(x, y); if (hit) hit.tap(); return !!hit; }
  grab(x, y) {
    this.drop(); const pig = this.find(x, y); if (!pig) return false;
    this.hand = { pig, x: pig.x - x / this.unit, up: pig.up + y / this.unit }; pig.hold(); this.drag(x, y); pig.event("grab"); return true;
  }
  drag(x, y) {   // over は、指が画面の端をどれだけ越えたか。side は左右の端かどうか
    const h = this.hand; if (!h) return;
    const p = h.pig, gx = h.x + x / this.unit, gu = h.up - y / this.unit, top = this.lid + 0.7, sx = max(p.left - gx, gx - p.right), su = max(-gu, gu - top);
    p.held = { x: clamp(gx, p.left, p.right), up: clamp(gu, 0, top), over: max(sx, su), side: sx > su };
  }
  drop() { if (this.hand) { this.hand.pig.held = null; this.hand = null; } }
  get roof() { return max(0, this.place ? this.ground - 0.5 : this.hgt - 3); }   // 歩ける、いちばん上
  get lid() { return this.place ? max(this.roof, this.hgt - 1.8) : this.roof; }   // つかんで持ち上げられる、いちばん上。遊び場では空まで
  step(dt) {
    if (this.hgt > 2) this.pigs.forEach(p => { if (!p.placed) { p.placed = true; p.x = rnd(p.left, p.right); p.up = rnd(0, p.top); } });   // 大きさが決まってから置く
    this.age += dt;
    this.pigs.forEach(p => { p.step(dt); for (const list of [this.foods, this.poops, this.dust]) for (const o of list) if (o.pre === undefined) o.pre = this.shrink(p.x, p.z, p.up); });   // 出した物は、その子と同じ割合で小さく描く
    if (this.place) for (const b of this.plants) if (b.solid) for (const p of this.pigs) {   // 岩や丸太は通り抜けない
      const d = p.up - b.up, k = p.far, deep = p.body.deep * k * 0.8 + 0.1; if (p.held || abs(d) >= deep || abs(p.x - b.x) > b.solid + p.body.edge * k * 0.8) continue;
      p.up = clamp(p.up + (d < 0 && p.up > 0.02 ? -1 : 1) * min(4 * dt * k, deep - abs(d)), 0, max(p.up, p.top));
    }
    this.pigs.forEach((a, i) => this.pigs.slice(i + 1).forEach(b => {   // 体がめり込まないように、重なったら手前と奥に分かれる
      const d = a.up - b.up, s = d === 0 ? (i % 2 ? 1 : -1) : Math.sign(d), k = this.far(a.up), deep = (a.body.deep + b.body.deep) / 2 * k; if (abs(a.x - b.x) > (a.body.edge + b.body.edge) * 0.92 * k || abs(d) > deep - 0.01 || a.held || b.held) return;
      const m = min(0.5 * dt, (deep - abs(d)) / 2); a.up = clamp(a.up + s * m, 0, max(a.up, a.top)); b.up = clamp(b.up - s * m, 0, max(b.up, b.top));
    }));
    for (const o of this.poops) {
      o.t += dt;
      if (o.y > 0.05 || o.vy > 0) { o.vy -= 9 * dt; o.y += o.vy * dt; o.x += o.vx * dt; o.z += o.vz * dt; o.a += dt * 3; if (o.y < 0.05) { o.y = 0.05; o.vy = o.vy < -0.8 ? -o.vy * 0.3 : 0; o.vx *= 0.4; o.vz *= 0.4; } }
    }
    this.poops = this.poops.filter(o => o.t < 11);   // 10 秒残って、最後の 1 秒で縮んで消える
    for (const o of this.dust) { o.t += dt; o.x += o.vx * dt; o.y = max(0.03, o.y + o.vy * dt); o.z += o.vz * dt; o.vy -= 3 * dt; } this.dust = this.dust.filter(o => o.t < 0.8);
    this.foods.forEach(f => { f.t += dt; if (!f.left) f.gone += dt; }); this.foods = this.foods.filter(f => f.gone < 1.2);
    this.zs.forEach(z => z.t += dt); this.zs = this.zs.filter(z => z.t < 2.6 && z.pig.queue[0] && z.pig.queue[0].sleeping);
  }
  render() {
    const a = this.tilt, sx = 2 / this.w, sy = 2 / this.hgt, floor = 0.35;   // 少し上から見る。地面は canvas の下から floor の高さ
    const proj = chain(T(0, -1 + floor * sy, 0), S(sx, sy, -0.004), RX(a), RY(this.spinView)), turned = mul(RX(a), RY(this.spinView)), paint = this.paint;
    paint.begin(proj, turned);
    const pres = this.pigs.map(p => this.shrink(p.x, p.z, p.up)), plants = this.plants;
    for (const b of plants) paint.dot(T(b.x, 0.003, this.deep(b.up)), [b.solid ? b.solid * 1.25 : b.w * 0.40, 0.001, b.solid ? b.solid * 0.45 : b.w * 0.14], [0, 0, 0], 3, 0.35);
    this.pigs.forEach((p, i) => { if (this.place && p.up > this.ground) return; paint.pre = pres[i]; const k = 1 / (1 + p.y * 0.7); paint.dot(chain(T(p.x, 0.005, p.z), RY(-p.h), T((0.05 - 0.35 * p.p.stand) * p.body.size, 0, 0)), [p.body.shade[0] * (1 - 0.35 * p.p.stand) * k, 0.001, p.body.shade[1] * k], [0, 0, 0], 3, 0.42 * k); });
    for (const f of this.foods) { const s = (f.size || 1) * (f.kind === "grass" ? 0.42 : 0.40) * smooth(1.2, 0.3, f.gone) * smooth(0, 0.4, f.t); paint.pre = f.pre; paint.dot(T(f.x, 0.004, f.z), [s, 0.001, s], [0, 0, 0], 3, 0.35); }
    this.pigs.forEach((p, i) => { paint.pre = pres[i]; p.draw(paint); });
    for (const f of this.foods) { paint.pre = f.pre; drawFood(paint, f); }
    for (const o of this.poops) { const s = o.s * smooth(11, 10, o.t); if (s > 0.02) paint.pre = o.pre, paint.dot(chain(T(o.x, o.y * s, o.z), RY(o.a)), [0.105 * s, 0.052 * s, 0.052 * s], [0.20, 0.13, 0.07]); }
    for (const o of this.dust) { const s = o.s * smooth(0.8, 0.2, o.t); if (s > 0.008) paint.pre = o.pre, paint.dot(T(o.x, o.y, o.z), [s, s, s], SAND); }   // 砂浴びの砂
    for (const p of this.pigs) if (p.hurt) {   // 頭のまわりを回る星
      const n = 4, o = 0.3 + 0.7 * p.body.size, s = o * smooth(0, 0.15, p.hurt.t) * smooth(2.6, 2.2, p.hurt.t); if (s < 0.02) continue; paint.pre = this.shrink(p.x, p.z, p.up);
      for (let i = 0; i < n; i++) {
        const b = p.hurt.t * 5 + i * 2 * PI / n, m = chain(T(p.x + cos(p.h) * p.body.head[0] + 0.52 * o * cos(b), p.y + p.body.head[1] + 0.06 * sin(b * 2), p.z + 0.35 * o + 0.40 * o * sin(b)), RY(-this.spinView), RX(-a), RZ(b));
        for (let k = 0; k < 3; k++) paint.dot(mul(m, RZ(k * PI / 3)), [0.12 * s, 0.032 * s, 0.032 * s], STAR);
      }
    }
    for (const z of this.zs) {   // Z の字
      const f = z.t / 2.6, o = 0.3 + 0.7 * z.pig.body.size, s = o * (0.10 + 0.13 * f) * smooth(0, 0.12, f) * smooth(1, 0.8, f); if (s < 0.01) continue; paint.pre = this.shrink(z.pig.x, z.pig.z, z.pig.up);
      const m = chain(T(z.pig.x + cos(z.pig.h) * (z.pig.body.head[0] + 0.05) + o * (0.25 * f + 0.10 * sin(f * 7)), z.pig.body.head[1] - z.pig.lying + 1.10 * o * f, z.pig.z + 0.6), RY(-this.spinView), RX(-a), RZ(z.s)), col = [0.56, 0.68, 0.92];
      paint.dot(mul(m, T(0, s, 0)), [s, s * 0.22, s * 0.2], col); paint.dot(mul(m, T(0, -s, 0)), [s, s * 0.22, s * 0.2], col); paint.dot(mul(m, RZ(0.86)), [s * 1.25, s * 0.22, s * 0.2], col);
    }
    if (!this.place) return;
    AIR[SCENES[this.place].air](paint, this, this.age);
    paint.pre = null; paint.plants(plants.map(b => [b.name, b.x, this.deep(b.up), b.w, b.h, b.solid ? 0 : b.h * (0.035 * sin(this.age * 1.5 + b.x * 0.5) + 0.018 * sin(this.age * 3.7 + b.i * 2))]), proj);
  }
  start() {
    if (this.on) return; this.on = true; this.last = 0;
    const loop = now => {
      if (!this.on) return; root.requestAnimationFrame(loop);
      const gap = (now - this.last) / 1000, asleep = this.pigs.every(p => p.queue[0] && p.queue[0].sleeping && p.t > 3);
      if (gap < (asleep ? 0.06 : this.pigs.length > 25 ? 0.028 : 0.010)) return;   // 寝ているあいだは描く回数を減らす。120Hz の画面でも 60 回まで、26 匹からは 30 回まで。電池の節約
      this.last = now; this.resize(); this.step(min(0.1, gap)); this.render(); this.onFrame();
    };
    root.requestAnimationFrame(loop);
  }
  stop() { this.on = false; }
}
root.Oro = { World, COLORS, SCENES, ACTIONS: Object.keys(ACTIONS), DEGU_ACTIONS: Object.keys(DEGU), FROG_ACTIONS: Object.keys(FROG), GECKO_ACTIONS: Object.keys(GECKO) };
})(typeof window === "undefined" ? globalThis : window);
