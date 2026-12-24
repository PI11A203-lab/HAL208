// 炎・光の表示（指先の火、ロケットフィストの噴射、チャージの光）。
// 炎の本体は、流体シミュレーションで計算した炎の連番画像（assets/fx/fire-flipbook.jpg、8×8コマ）を
// 板に貼って再生します。そこに、火の粉、煙、腕を照らす光を重ねます。
// 作り方は assets/fx/README.md を参照してください。
import * as THREE from 'three';
import { FIRE_FLIPBOOK } from './config.js';

// 画質：'high'（煙・炎2枚重ね・ブルーム）/ 'low'（炎1枚と火の粉・光だけ）
const fx = { quality: 'high' };
export function configureFx({ quality } = {}) {
  if (quality) fx.quality = quality;
}
export const fxQuality = () => fx.quality;

// ブルーム（にじみ）の対象を入れるレイヤー（bloom.js）
export const GLOW_LAYER = 1;
// object とその子をブルームの対象にする
export function markGlow(object) {
  object.traverse((o) => o.layers.enable(GLOW_LAYER));
  return object;
}

// 中心が明るく外へぼける丸いテクスチャ（加算合成で光って見える）
let glowTexture = null;
export function makeGlowTexture() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

// 煙用：ふちがやわらかく、少しむらのある丸
let smokeTexture = null;
function makeSmokeTexture() {
  if (smokeTexture) return smokeTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 64 + (Math.random() - 0.5) * 50, y = 64 + (Math.random() - 0.5) * 50, rad = 18 + Math.random() * 28;
    const r = g.createRadialGradient(x, y, 0, x, y, rad);
    r.addColorStop(0, 'rgba(255,255,255,0.22)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
  }
  smokeTexture = new THREE.CanvasTexture(c);
  return smokeTexture;
}

let fireTexture = null;
function loadFireTexture() {
  if (fireTexture) return fireTexture;
  fireTexture = new THREE.TextureLoader().load(FIRE_FLIPBOOK.url, undefined, undefined,
    (e) => console.warn('炎の画像を読み込めませんでした。', e));
  fireTexture.colorSpace = THREE.SRGBColorSpace;
  return fireTexture;
}

// 光を足す合成。キャンバスは映像の上に重ねる透明な層で、ブラウザーは「色 ≦ 不透明度」（前乗算アルファ）を前提に重ねる。
// 色だけを足して不透明度を 0 のままにすると、Mac の Chrome などでは光が消えたり欠けたりするため、
// シェーダーの最後で LIGHT_ALPHA により不透明度を色の明るさ（RGBの最大値）にそろえ、色と一緒に足す。
// 黒い部分は不透明度 0 のままなので映像を隠さず、明るい部分ほど光の色に置き換わる。
export const ADD_LIGHT = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };
export const LIGHT_ALPHA = /* glsl */'gl_FragColor.a = clamp(max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.b), 0.0, 1.0);';

// 光の粒（火の粉）：中心が明るい丸。色は頂点ごと、size はピクセル
export function lightPointsMaterial(size = 4) {
  return new THREE.ShaderMaterial({
    uniforms: { size: { value: size } },
    vertexShader: /* glsl */`
      uniform float size; varying vec3 vColor;
      void main() { vColor = color; gl_PointSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float g = (1.0 - smoothstep(0.0, 1.0, r));
        gl_FragColor = vec4(vColor * g * g, 1.0);
        #include <colorspace_fragment>
        ${LIGHT_ALPHA}
      }`,
    vertexColors: true, transparent: true, depthWrite: false, depthTest: false, ...ADD_LIGHT,
  });
}
// 光の線（火花の筋）：色は頂点ごと
export function lightLinesMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      varying vec3 vColor;
      void main() { vColor = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
        ${LIGHT_ALPHA}
      }`,
    vertexColors: true, transparent: true, depthWrite: false, depthTest: false, ...ADD_LIGHT,
  });
}

// 炎の連番画像を再生する板。swap：1 で色を青系に入れ替える（噴射用）
const FIRE_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FIRE_FRAG = /* glsl */`
  uniform sampler2D map; uniform float frame; uniform float cols; uniform float rows;
  uniform float intensity; uniform float swap; uniform float flip;
  varying vec2 vUv;
  vec3 cell(float i, vec2 uv) {
    float c = mod(i, cols), r = floor(i / cols);
    return texture2D(map, vec2((c + uv.x) / cols, 1.0 - (r + 1.0 - uv.y) / rows)).rgb;
  }
  void main() {
    vec2 uv = vec2(mix(vUv.x, 1.0 - vUv.x, flip), vUv.y);
    uv = clamp(uv, vec2(0.004), vec2(0.996));
    float n = cols * rows, f = floor(frame), t = frame - f;
    vec3 c = mix(cell(mod(f, n), uv), cell(mod(f + 1.0, n), uv), t);
    // 付け根：画像の下端で切れて見えないよう、細く暗くしてから立ち上げる。火は根元を青くする（ろうそく・ガスの炎のように）
    float y = vUv.y;
    float rise = smoothstep(0.0, 0.15, y);
    float width = mix(0.06, 0.5, smoothstep(0.0, 0.3, y));
    float taper = (1.0 - smoothstep(width * 0.45, width, abs(vUv.x - 0.5)));
    float blueZone = (1.0 - smoothstep(0.08, 0.24, y)) * (1.0 - swap);
    vec3 blue = vec3(0.2, 0.45, 1.0) * dot(c, vec3(0.4, 0.4, 0.2));
    c = mix(c, blue, blueZone * 0.8);
    // 根元は暗く、上へ行くほど明るい（白く飛ばない）
    c *= rise * mix(0.45, 1.0, smoothstep(0.12, 0.4, y)) * mix(taper, 1.0, smoothstep(0.15, 0.35, y));
    c = mix(c, c.bgr * vec3(0.75, 0.95, 1.15), swap);
    gl_FragColor = vec4(c * intensity, 1.0);
    #include <colorspace_fragment>
    ${LIGHT_ALPHA}
  }`;

function makeFirePlane(swap, flip) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: loadFireTexture() }, frame: { value: 0 }, cols: { value: FIRE_FLIPBOOK.cols }, rows: { value: FIRE_FLIPBOOK.rows },
      intensity: { value: 1 }, swap: { value: swap }, flip: { value: flip } },
    vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG,
    transparent: true, depthWrite: false, depthTest: false, ...ADD_LIGHT,
  });
  // 炎の付け根（画像の下から base の位置）を原点にする
  const geo = new THREE.PlaneGeometry(1, 2);
  geo.translate(0, 1 - 2 * FIRE_FLIPBOOK.base, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}

// 炎を作る。variant：'fire'（指先の火）/ 'blue'（ロケットの噴射）
// update(dt, origin, scale, up)：origin＝炎の付け根 [x,y,z]（null で消していく）、scale＝炎の幅（ピクセル）、up＝炎の向き
export function createFlame({ variant = 'fire', light = true, embers = 40, smoke = 10, dramatic = false } = {}) {
  const swap = variant === 'blue' ? 1 : 0;
  const group = new THREE.Group();
  const planes = [makeFirePlane(swap, 0), makeFirePlane(swap, 1)].map(markGlow);
  const offsets = [Math.random() * 64, Math.random() * 64];
  group.add(...planes);
  // 根元の柔らかい発光と、炎を包む軌道。通常の炎には追加しない。
  const halo = dramatic ? markGlow(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { level: { value: 0 }, color: { value: new THREE.Color(variant === 'blue' ? 0x469dff : 0xff4b20) } },
    vertexShader: FIRE_VERT,
    fragmentShader: /* glsl */`
      uniform float level; uniform vec3 color; varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        float glow = exp(-r * r * 5.0) * (1.0 - smoothstep(0.5, 1.0, r));
        gl_FragColor = vec4(color * glow * level * 0.4, 1.0);
        #include <colorspace_fragment>
        ${LIGHT_ALPHA}
      }`,
    transparent: true, depthWrite: false, depthTest: false, ...ADD_LIGHT,
  }))) : null;
  const coronaGeo = dramatic ? new THREE.BufferGeometry() : null;
  const coronaPos = dramatic ? new Float32Array(48 * 6) : null;
  const coronaCol = dramatic ? new Float32Array(48 * 6) : null;
  const coronaMat = dramatic ? lightLinesMaterial() : null;
  const corona = dramatic ? markGlow(new THREE.LineSegments(coronaGeo, coronaMat)) : null;
  if (halo) { halo.renderOrder = 8; halo.visible = false; group.add(halo); }
  if (corona) {
    coronaGeo.setAttribute('position', new THREE.BufferAttribute(coronaPos, 3));
    coronaGeo.setAttribute('color', new THREE.BufferAttribute(coronaCol, 3));
    corona.frustumCulled = false; corona.renderOrder = 11; corona.visible = false; group.add(corona);
  }


  // 火の粉
  const ePos = new Float32Array(embers * 3), eCol = new Float32Array(embers * 3);
  const eVel = Array.from({ length: embers }, () => new THREE.Vector3());
  const eLife = new Float32Array(embers), eMax = new Float32Array(embers);
  const eGeo = new THREE.BufferGeometry();
  eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
  eGeo.setAttribute('color', new THREE.BufferAttribute(eCol, 3));
  const eMat = lightPointsMaterial(4);
  const emberPoints = new THREE.Points(eGeo, eMat);
  emberPoints.frustumCulled = false;
  emberPoints.renderOrder = 11;
  markGlow(emberPoints);
  for (let i = 0; i < embers; i++) ePos[i * 3 + 2] = -1e5;
  group.add(emberPoints);
  const emberColor = variant === 'blue' ? new THREE.Color(0x9fe8ff) : new THREE.Color(0xffa040);

  // 煙
  const puffs = Array.from({ length: smoke }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeSmokeTexture(), color: 0x3a3a3c, transparent: true,
      opacity: 0, depthWrite: false, depthTest: false }));
    s.visible = false;
    s.renderOrder = 4;
    s.userData = { life: 0, vel: new THREE.Vector3(), size: 1, spin: 0 };
    group.add(s);
    return s;
  });

  // 腕を照らす光（ライトの数が変わるとシェーダーの作り直しで一瞬止まるため、常に置いて明るさだけ変える）
  const lamp = light ? new THREE.PointLight(variant === 'blue' ? 0x60c8ff : 0xff7a20, 0, 1, 0) : null;
  if (lamp) group.add(lamp);

  let level = 0, time = Math.random() * 10, emberAcc = 0, smokeAcc = 0, nextEmber = 0, nextPuff = 0;
  const last = new THREE.Vector3(), upV = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3();
  let lastScale = 20;

  return {
    object: group,
    update(dt, origin, scale = 20, up = [0, 1, 0]) {
      time += dt;
      const on = Boolean(origin);
      // 点く時はすばやく、消える時は少しゆっくり
      level += ((on ? 1 : 0) - level) * Math.min(1, dt * (on ? 9 : 5));
      if (on) { last.fromArray(origin); lastScale = scale; upV.fromArray(up).normalize(); }
      const high = fx.quality === 'high';
      const visible = level > 0.02;
      const w = lastScale * (dramatic ? 3.8 : 3) * (0.6 + 0.4 * level);
      const angle = Math.atan2(-upV.x, upV.y);            // 画面の中で炎を up の向きに回す
      side.set(upV.y, -upV.x, 0);
      planes.forEach((p, i) => {
        p.visible = visible && (i === 0 || high);
        p.position.copy(last);
        p.position.z += 4 + i;
        p.rotation.set(0, 0, angle);
        const flick = 1 + 0.06 * Math.sin(time * 23 + i * 2) + 0.04 * Math.sin(time * 37 + i);
        p.scale.set(w * (i ? 0.85 : 1), w * flick * (i ? 0.9 : 1) * (dramatic ? 1.2 : 1), 1);
        p.material.uniforms.frame.value = time * FIRE_FLIPBOOK.fps + offsets[i];
        p.material.uniforms.intensity.value = level * (i ? 0.4 : 0.85);
      });
      if (halo) {
        halo.visible = visible; halo.position.copy(last).addScaledVector(upV, w * 0.35);
        halo.position.z += 3; halo.scale.setScalar(w * 2.5); halo.material.uniforms.level.value = level;
      }
      if (corona) {
        corona.visible = visible && high;
        for (let i = 0; i < 48; i++) {
          const band = Math.floor(i / 24), step = i % 24;
          for (let end = 0; end < 2; end++) {
            const a = (step + end) / 24 * Math.PI * 2 + time * (band ? -1.2 : 1.0);
            const radius = w * (0.28 + band * 0.13), along = w * (0.2 + band * 0.45);
            const index = i * 6 + end * 3;
            coronaPos.set([last.x + side.x * Math.cos(a) * radius + upV.x * (along + Math.sin(a) * radius * 0.3),
              last.y + side.y * Math.cos(a) * radius + upV.y * (along + Math.sin(a) * radius * 0.3), last.z + 7], index);
            const fade = level * (0.1 + 0.6 * Math.pow(Math.max(0, Math.sin(a * 2 + time)), 4));
            coronaCol.set([emberColor.r * fade, emberColor.g * fade, emberColor.b * fade], index);
          }
        }
        coronaGeo.attributes.position.needsUpdate = true; coronaGeo.attributes.color.needsUpdate = true;
      }
      // 火の粉：炎の中から舞い上がる
      if (on && embers) {
        emberAcc += dt * (dramatic ? 52 : 26);
        while (emberAcc >= 1) {
          emberAcc -= 1;
          const i = nextEmber++ % embers;
          const a = Math.random() * w * 0.9;
          ePos.set([last.x + upV.x * a + side.x * (Math.random() - 0.5) * w * 0.25,
            last.y + upV.y * a + side.y * (Math.random() - 0.5) * w * 0.25, last.z + 6], i * 3);
          eVel[i].copy(upV).multiplyScalar(w * (0.8 + Math.random() * 1.4)).addScaledVector(side, (Math.random() - 0.5) * w * 0.8);
          eLife[i] = eMax[i] = 0.5 + Math.random() * 0.9;
        }
      }
      for (let i = 0; i < embers; i++) {
        if (eLife[i] <= 0) { ePos[i * 3 + 2] = -1e5; continue; }
        eLife[i] -= dt;
        eVel[i].addScaledVector(side, Math.sin(time * 9 + i) * w * 2 * dt);
        ePos[i * 3] += eVel[i].x * dt; ePos[i * 3 + 1] += eVel[i].y * dt;
        const k = Math.max(0, eLife[i] / eMax[i]);
        const flicker = 0.6 + 0.4 * Math.sin(time * 30 + i * 7);
        eCol.set([emberColor.r * k * flicker, emberColor.g * k * k * flicker, emberColor.b * k * k * flicker], i * 3);
      }
      eMat.uniforms.size.value = Math.max(3, lastScale * 0.14);
      eGeo.attributes.position.needsUpdate = true;
      eGeo.attributes.color.needsUpdate = true;
      // 煙：炎の先から立ちのぼって広がる
      if (on && high && smoke) {
        smokeAcc += dt * 7;
        while (smokeAcc >= 1) {
          smokeAcc -= 1;
          const p = puffs[nextPuff++ % smoke];
          p.visible = true;
          p.position.copy(last).addScaledVector(upV, w * (1.1 + Math.random() * 0.3));
          p.position.z += 2;
          p.userData.life = 1;
          p.userData.vel.copy(upV).multiplyScalar(w * (0.5 + Math.random() * 0.4)).addScaledVector(side, (Math.random() - 0.5) * w * 0.4);
          p.userData.size = w * (0.35 + Math.random() * 0.25);
          p.material.rotation = Math.random() * 6.28;
          p.userData.spin = (Math.random() - 0.5) * 1.5;
        }
      }
      for (const p of puffs) {
        const d = p.userData;
        if (d.life <= 0) { p.visible = false; continue; }
        d.life -= dt * 0.7;
        p.position.addScaledVector(d.vel, dt);
        p.material.rotation += d.spin * dt;
        const age = 1 - d.life;
        p.scale.setScalar(d.size * (1 + age * 2.2));
        p.material.opacity = Math.max(0, Math.sin(Math.PI * Math.min(1, age * 1.3)) * 0.16 * (variant === 'blue' ? 0.6 : 1));
      }
      // 光：炎に合わせてちらつく
      if (lamp) {
        lamp.position.copy(last).addScaledVector(upV, w * 0.35);
        lamp.position.z += lastScale * 2;
        lamp.distance = lastScale * 14;
        lamp.intensity = visible ? level * (9 + 2.5 * Math.sin(time * 19) + 1.5 * Math.sin(time * 31)) : 0;
      }
    },
    // 映像が止まった時などに即座に消す（フェードさせない）。次の update で必要になれば再び点く
    reset() {
      level = 0;
      if (halo) halo.visible = false;
      if (corona) corona.visible = false;
      planes.forEach((p) => { p.visible = false; });
      for (let i = 0; i < embers; i++) { eLife[i] = 0; ePos[i * 3 + 2] = -1e5; }
      eGeo.attributes.position.needsUpdate = true;
      puffs.forEach((p) => { p.visible = false; p.userData.life = 0; });
      if (lamp) lamp.intensity = 0;
    },
    dispose() {
      planes.forEach((p) => { p.geometry.dispose(); p.material.dispose(); });
      eGeo.dispose(); eMat.dispose();
      halo?.geometry.dispose(); halo?.material.dispose(); coronaGeo?.dispose(); coronaMat?.dispose();
      puffs.forEach((p) => p.material.dispose());
    },
  };
}
