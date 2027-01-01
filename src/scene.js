/**
 * The relief globe and the discs of real terrain that lift out of it.
 * Plain WebGL 2, no library. Frames are drawn only while something moves.
 *
 * Units: 1 is half the shorter side of the canvas, measured at z = 0.
 */
import { discFrag, discVert, globeFrag, globeVert, shadowFrag, shadowVert, solidFrag, solidVert } from './shaders.js';

const EYE = 3.4; // camera distance from z = 0
const OVERVIEW = { lat: 46, lon: -33 };
const RAD = Math.PI / 180;
const DISC_RINGS = 150;
const DISC_SEGMENTS = 300;

/* ---- Small maths ---- */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const toVec = ({ lat, lon }) => [
  Math.cos(lat * RAD) * Math.sin(lon * RAD),
  Math.sin(lat * RAD),
  Math.cos(lat * RAD) * Math.cos(lon * RAD),
];
const angle = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
/** Point a fraction t along the great circle from a to b. */
const along = (a, b, t) => {
  const w = angle(a, b);
  if (w < 1e-5) return b;
  const s = Math.sin(w);
  const p = Math.sin((1 - t) * w) / s;
  const q = Math.sin(t * w) / s;
  return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
};
/** Column-major 3x3 that turns the globe so `c` faces the camera with north up. */
const facing = (c) => {
  const east = unit(cross([0, 1, 0], c));
  const north = cross(c, east);
  return [east[0], north[0], c[0], east[1], north[1], c[1], east[2], north[2], c[2]];
};
const apply = (m, v) => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];
/** Spin about the disc's own axis, then lean it back. */
const leaning = (yaw, tilt) => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const a = Math.cos(tilt);
  const b = Math.sin(tilt);
  return [c, s * a, -s * b, -s, c * a, -c * b, 0, b, a]; // columns: east, north, up
};

/** A value that eases to its target and can be redirected mid-move. */
const spring = (value, time) => ({
  value,
  target: value,
  velocity: 0,
  time,
  step(dt) {
    const w = 2 / this.time;
    const x = w * dt;
    const k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const d = this.value - this.target;
    const v = (this.velocity + w * d) * dt;
    this.velocity = (this.velocity - w * v) * k;
    this.value = this.target + (d + v) * k;
    if (Math.abs(this.value - this.target) < 4e-4 && Math.abs(this.velocity) < 4e-3) this.snap();
  },
  snap() {
    this.value = this.target;
    this.velocity = 0;
  },
  get moving() {
    return this.value !== this.target || this.velocity !== 0;
  },
});

/* ---- WebGL helpers ---- */

const buildProgram = (gl, vert, frag) => {
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(shaders.map((s) => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(program));
  }
  const u = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i += 1) {
    const { name } = gl.getActiveUniform(program, i);
    u[name] = gl.getUniformLocation(program, name);
  }
  return { program, u };
};

const buildMesh = (gl, attributes, index) => {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = attributes.map(({ data, size }, i) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
    return buffer;
  });
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return {
    draw() {
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    },
    free() {
      for (const b of [...buffers, ibo]) gl.deleteBuffer(b);
      gl.deleteVertexArray(vao);
    },
  };
};

/** Triangles for a grid of (rows + 1) x (cols + 1) vertices, wound to face outward. */
const gridIndex = (rows, cols) => {
  const index = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * (cols + 1) + c;
      const b = a + cols + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return index;
};

const sphereMesh = (gl, rows, cols) => {
  const data = [];
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      data.push(...toVec({ lat: 90 - (r / rows) * 180, lon: (c / cols) * 360 - 180 }));
    }
  }
  return buildMesh(gl, [{ data, size: 3 }], gridIndex(rows, cols));
};

/** x, y on the unit disc, and 1 for the lower edge of the side wall. */
const discMesh = (gl) => {
  const data = [];
  for (let r = 0; r <= DISC_RINGS + 1; r += 1) {
    const radius = Math.min(r, DISC_RINGS) / DISC_RINGS;
    for (let s = 0; s <= DISC_SEGMENTS; s += 1) {
      const a = (s / DISC_SEGMENTS) * Math.PI * 2;
      data.push(Math.cos(a) * radius, Math.sin(a) * radius, r > DISC_RINGS ? 1 : 0);
    }
  }
  return buildMesh(gl, [{ data, size: 3 }], gridIndex(DISC_RINGS + 1, DISC_SEGMENTS));
};

/** One tube through all the stops. Each vertex carries how far along the trip it is. */
const routeMesh = (gl, points) => {
  const position = [];
  const normal = [];
  const progress = [];
  const index = [];
  const sides = 6;
  const steps = 40;
  const seen = {};
  points.slice(1).forEach((to, leg) => {
    const from = points[leg];
    const w = angle(from, to);
    if (w < 1e-4) return;
    // Trips over the same ground get a higher arc each time, so each can be seen.
    const key = [from, to].map((p) => p.join()).sort().join();
    seen[key] = (seen[key] ?? 0) + 1;
    const lift = Math.min(0.24, 0.16 * w + 0.012) * (1 + 0.45 * (seen[key] - 1));
    const at = (t) => along(from, to, t).map((v) => v * (1.012 + lift * Math.sin(Math.PI * t)));
    const side = unit(cross(from, to));
    const base = position.length / 3;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const p = at(t);
      const ahead = at(t + 0.01);
      const up = unit(cross(side, unit([ahead[0] - p[0], ahead[1] - p[1], ahead[2] - p[2]])));
      for (let s = 0; s <= sides; s += 1) {
        const a = (s / sides) * Math.PI * 2;
        const n = side.map((v, k) => v * Math.cos(a) + up[k] * Math.sin(a));
        position.push(...p.map((v, k) => v + n[k] * 0.0055));
        normal.push(...n);
        progress.push(leg + t);
      }
    }
    for (const i of gridIndex(steps, sides)) index.push(base + i);
  });
  if (!index.length) return null;
  return buildMesh(
    gl,
    [
      { data: position, size: 3 },
      { data: normal, size: 3 },
      { data: progress, size: 1 },
    ],
    index,
  );
};

/** `photo` keeps the colours and adds mipmaps; otherwise only the red channel is kept. */
const loadTexture = async (gl, url, wrap, photo = false) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  if (photo) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  image.close();
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
};

/* ---- Scene ---- */

export const createScene = async ({ canvas, labels, sites, scenes, stops, reduced, onPick, onLost }) => {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, failIfMajorPerformanceCaveat: false });
  if (!gl) throw new Error('WebGL 2 is not available');

  const globe = buildProgram(gl, globeVert, globeFrag);
  const disc = buildProgram(gl, discVert, discFrag);
  const solid = buildProgram(gl, solidVert, solidFrag);
  const shadow = buildProgram(gl, shadowVert, shadowFrag);
  const globeMesh = sphereMesh(gl, 160, 320);
  const ballMesh = sphereMesh(gl, 12, 18);
  const terrainMesh = discMesh(gl);
  const quadMesh = buildMesh(gl, [{ data: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], size: 3 }], [0, 1, 2, 2, 1, 3]);
  const [globeMap, globePhoto] = await Promise.all([
    loadTexture(gl, '/terrain/globe.webp', gl.REPEAT),
    loadTexture(gl, '/terrain/globe-photo.webp', gl.REPEAT, true),
  ]);

  const points = Object.fromEntries(sites.map((s) => [s.slug, { ...s, at: toVec(s) }]));
  const terrain = new Map(); // scene id to its textures, oldest use first

  let route = null;
  let list = [];
  let goal = null; // index into list, or null for the overview
  let center = toVec(OVERVIEW); // the spot on the globe that faces the camera
  let from = center; // where the current turn began
  let wanted = null; // scene id to show at the goal, or null
  let onDisc = null; // scene id of the terrain that is out
  const turn = spring(1, 0.55); // 0 to 1 along the current turn
  const out = spring(0, 0.42); // 0: terrain sits in the globe, 1: fully lifted out
  const trip = spring(0, 0.6); // how much of the route is coloured in
  const rise = spring(1, 0.16); // 0 while one terrain is swapped for another in place
  const yaw = spring(0, 0.3);
  let dragYaw = 0;
  let scrollYaw = 0;
  const nudge = { x: spring(0, 0.3), y: spring(0, 0.3) }; // dragging the globe

  let frame = 0;
  let last = 0;
  let alive = true;
  let pins = []; // on-screen pins, for picking

  const goalSite = () => (goal === null ? null : points[list[goal]?.slug]);
  const goalAt = () => goalSite()?.at ?? toVec(OVERVIEW);

  const roomy = () => Math.min(canvas.width, canvas.height) > 800 && !navigator.connection?.saveData;

  /** Heights and the small image first; the large image follows for the scene on show. */
  const load = (id, full) => {
    if (!id) return;
    let t = terrain.get(id);
    if (!t) {
      t = { ready: false };
      t.first = Promise.all([
        loadTexture(gl, `/terrain/${id}.webp`, gl.CLAMP_TO_EDGE),
        loadTexture(gl, `/terrain/${id}-s.webp`, gl.CLAMP_TO_EDGE, true),
      ]).then(
        ([map, photo]) => {
          Object.assign(t, { map, photo, ready: true });
          wake();
        },
        () => {
          t.failed = true; // stay on the globe
          wake();
        },
      );
    }
    terrain.delete(id);
    terrain.set(id, t);
    if (full && roomy() && !t.large) {
      t.large = true;
      t.first
        .then(() => (wanted === id && !t.failed ? loadTexture(gl, `/terrain/${id}-l.webp`, gl.CLAMP_TO_EDGE, true) : null))
        .then((photo) => {
          if (!photo) {
            t.large = false;
            return;
          }
          gl.deleteTexture(t.photo);
          t.photo = photo;
          wake();
        })
        .catch(() => {}); // the small image stays
    }
    // Keep graphics memory bounded on long visits.
    for (const [old, o] of terrain) {
      if (terrain.size <= 6) break;
      if (!o.ready || old === onDisc || old === wanted) continue;
      gl.deleteTexture(o.map);
      gl.deleteTexture(o.photo);
      terrain.delete(old);
    }
  };
  const ready = (id) => Boolean(id && terrain.get(id)?.ready);

  /* ---- Motion ---- */

  const springs = [turn, out, trip, rise, yaw, nudge.x, nudge.y];

  let discSlug = null; // the stop that the terrain on show rose from

  const plan = () => {
    const slug = goalSite()?.slug ?? null;
    const leaving = onDisc && discSlug !== slug;
    if (leaving) {
      out.target = 0;
      if (out.value < 0.02) onDisc = null;
    }
    // Start turning while the old disc is still sinking back.
    turn.target = onDisc && discSlug !== slug && out.value > 0.55 ? turn.value : 1;
    if (!onDisc && slug && turn.value > 0.9 && ready(wanted)) {
      onDisc = wanted;
      discSlug = slug;
    }
    if (onDisc && discSlug === slug) {
      out.target = 1;
      const swap = onDisc !== wanted && ready(wanted);
      rise.target = swap ? 0 : 1;
      if (swap && rise.value < 0.04) onDisc = wanted;
    } else {
      rise.target = 1;
    }
  };

  const tick = (now) => {
    frame = 0;
    if (!alive) return;
    const dt = last ? Math.min(0.04, (now - last) / 1000) : 1 / 60;
    last = now;
    plan();
    if (reduced.matches) {
      // No flight: jump to where it would have ended.
      for (let i = 0; i < 3; i += 1) {
        for (const s of springs) s.snap();
        plan();
      }
      for (const s of springs) s.snap();
    } else {
      for (const s of springs) s.step(dt);
    }
    center = along(from, goalAt(), clamp(turn.value, 0, 1));
    draw();
    const waiting = goalSite() ? onDisc !== wanted && ready(wanted) : onDisc !== null;
    if (springs.some((s) => s.moving) || waiting) wake();
    else last = 0;
  };
  const wake = () => {
    if (!frame && alive) frame = requestAnimationFrame(tick);
  };

  /* ---- Drawing ---- */

  let width = 0;
  let height = 0;
  let scale = [1, 1];

  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const short = Math.min(width, height);
    scale = [short / width, short / height];
    wake();
  };

  const toScreen = (p) => {
    const k = EYE / (EYE - p[2]);
    return [(p[0] * k * scale[0] * 0.5 + 0.5) * width, (0.5 - p[1] * k * scale[1] * 0.5) * height];
  };

  const place = ({ program, u }, rotation, offset, size) => {
    gl.useProgram(program);
    gl.uniform3f(u.uView, scale[0], scale[1], EYE);
    gl.uniformMatrix3fv(u.uTurn, false, rotation);
    gl.uniform3fv(u.uOffset, offset);
    gl.uniform1f(u.uSize, size);
  };

  const draw = () => {
    const o = clamp(out.value, 0, 1);
    const back = ease(o);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // Globe: centred, then moved up and behind once the terrain is out.
    const dragged = unit([
      center[0],
      clamp(center[1], -0.97, 0.97),
      center[2],
    ]);
    const lon = Math.atan2(dragged[0], dragged[2]) / RAD - nudge.x.value;
    const lat = clamp(Math.asin(dragged[1]) / RAD + nudge.y.value, -80, 80);
    const rotation = facing(toVec({ lat, lon }));
    const size = mix(0.94, 0.56, back);
    const offset = [mix(0, 0.34, back), mix(0, 0.52, back), mix(0, -1.7, back)];

    place(globe, rotation, offset, size);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, globeMap);
    gl.uniform1i(globe.u.uMap, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, globePhoto);
    gl.uniform1i(globe.u.uPhoto, 1);
    gl.uniform1f(globe.u.uFade, back);
    globeMesh.draw();

    place(solid, rotation, offset, size);
    gl.uniform1f(solid.u.uFade, back);
    gl.uniform4f(solid.u.uBall, 0, 0, 0, 0);
    gl.uniform1f(solid.u.uTrip, trip.value);
    route?.draw();
    const active = goalSite();
    for (const slug of new Set(list.map((s) => s.slug))) {
      const r = points[slug] === active ? 0.026 : 0.017;
      gl.uniform4f(solid.u.uBall, ...points[slug].at.map((v) => v * 1.014), r);
      ballMesh.draw();
    }

    if (onDisc && o > 0.004) {
      const site = scenes[onDisc];
      const held = terrain.get(onDisc);
      const lift = ease(clamp(o * 1.05, 0, 1));
      const turned = leaning(yaw.value - 0.35 * (1 - lift), 1.06 * ease(clamp(o * 1.4 - 0.4, 0, 1)));
      const at = [0, mix(0, -0.16, lift), mix(0.92, 0.1, lift) + 0.4 * Math.sin(Math.PI * lift)];
      const big = mix(0.02, 0.88, lift);

      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      place(shadow, turned, at, big);
      gl.uniform1f(shadow.u.uFade, lift * lift);
      quadMesh.draw();
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      const up = ease(clamp(rise.value, 0, 1));
      const full = ((site.max - site.min) / 1000 / (site.km / 2)) * site.exaggeration;
      const tall = full * ease(clamp(o * 1.5 - 0.5, 0, 1)) * up + 0.001;
      place(disc, turned, at, big);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, held.map);
      gl.uniform1i(disc.u.uMap, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, held.photo);
      gl.uniform1i(disc.u.uPhoto, 1);
      gl.uniform1f(disc.u.uRise, tall);
      gl.uniform1f(disc.u.uVeil, 0.85 * (1 - up));
      const [azimuth, elevation] = site.sun.map((v) => v * RAD);
      const flat = Math.cos(elevation);
      gl.uniform3f(disc.u.uSun, Math.sin(azimuth) * flat, Math.cos(azimuth) * flat, Math.sin(elevation));
      terrainMesh.draw();

      if (site.pin) {
        // A pin at the exact coordinates, which are the middle of the disc.
        place(solid, turned, at, big);
        gl.uniform1f(solid.u.uFade, 0);
        const top = tall + 0.16 * lift;
        gl.uniform4f(solid.u.uBall, 0, 0, top, 0.024);
        ballMesh.draw();
        gl.uniform4f(solid.u.uBall, 0, 0, top / 2, -top / 2);
        ballMesh.draw();
      }
    }

    drawLabels(rotation, offset, size, o);
  };

  /* ---- Place names ---- */

  const tags = {};
  const drawLabels = (rotation, offset, size, o) => {
    const on = o < 0.05;
    labels.style.opacity = on && goal === null ? 1 : 0;
    pins = [];
    if (!on) return;
    const taken = [];
    for (const slug of new Set(list.map((s) => s.slug))) {
      const v = apply(rotation, points[slug].at);
      const facingUs = v[2] > 0.2;
      const [x, y] = toScreen(v.map((c, i) => c * size * 1.02 + offset[i]));
      if (facingUs) pins.push({ slug, x, y });
      tags[slug] ??= labels.appendChild(Object.assign(document.createElement('span'), { textContent: points[slug].town }));
      const tag = tags[slug];
      const w = (tag.w ||= tag.offsetWidth);
      // Try the right, left, upper and lower side of the pin; drop the name if none is free.
      const box = [
        [x + 11, y - 9],
        [x - 11 - w, y - 9],
        [x - w / 2, y - 31],
        [x - w / 2, y + 13],
      ].find(
        ([bx, by]) =>
          facingUs &&
          bx > 2 &&
          bx + w < width - 2 &&
          taken.every((t) => bx > t[0] + t[2] + 4 || bx + w + 4 < t[0] || Math.abs(by - t[1]) > 19),
      );
      tag.style.visibility = box ? 'visible' : 'hidden';
      if (box) {
        tag.style.transform = `translate(${box[0]}px, ${box[1]}px)`;
        taken.push([...box, w]);
      }
    }
    for (const slug of Object.keys(tags)) {
      if (!list.some((s) => s.slug === slug)) tags[slug].style.visibility = 'hidden';
    }
  };

  /* ---- Pointer ---- */

  const pinAt = (event) => {
    const box = canvas.getBoundingClientRect();
    const reach = event.pointerType === 'touch' ? 30 : 18;
    let best = null;
    for (const p of pins) {
      const d = Math.hypot(event.clientX - box.left - p.x, event.clientY - box.top - p.y);
      if (d < reach && d < (best?.d ?? Infinity)) best = { ...p, d };
    }
    return best;
  };

  let drag = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    drag = { x: event.clientX, y: event.clientY, moved: 0 };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) {
      canvas.classList.toggle('on-pin', Boolean(pinAt(event)));
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved < 5) return;
    canvas.classList.add('dragging');
    const reach = 130 / Math.min(width, height);
    if (out.value > 0.5) {
      dragYaw += (dx * reach * RAD) / 1.2;
      aim();
    } else {
      nudge.x.target += dx * reach;
      if (event.pointerType !== 'touch') nudge.y.target = clamp(nudge.y.target + dy * reach, -70, 50);
    }
    wake();
  });
  const release = (event) => {
    if (drag && event.type === 'pointerup' && drag.moved < 5) {
      const hit = pinAt(event);
      if (hit) onPick(list.find((s) => s.slug === hit.slug).id);
    }
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('webglcontextlost', () => {
    alive = false;
    onLost();
  });

  /* ---- Controls for main.js ---- */

  const setTrip = () => {
    trip.target = goal === null ? Math.max(0, list.length - 1) : goal;
  };

  const aim = () => {
    yaw.target = dragYaw + scrollYaw;
  };

  /** Fly to a stop and show one of its scenes there. null is the overview. */
  const go = (index, scene) => {
    const moved = index !== goal;
    goal = index;
    wanted = index === null ? null : (scene ?? null);
    if (moved) {
      from = center;
      turn.value = 0;
      turn.velocity = 0;
      if (angle(from, goalAt()) < 1e-4) turn.value = 1;
      nudge.x.target = 360 * Math.round(nudge.x.value / 360);
      nudge.y.target = 0;
      dragYaw = 0;
      aim();
      setTrip();
    }
    load(wanted, true);
    const next = list[(goal ?? -1) + 1];
    if (next) load(next.scene, false); // ready in advance
    wake();
  };

  /** Scrolling through a stop walks the viewer around its terrain. -1 to 1. */
  const orbit = (amount) => {
    scrollYaw = -amount * 0.9;
    aim();
    if (onDisc && !reduced.matches) wake();
  };

  const setStops = (next) => {
    list = next;
    route?.free();
    route = routeMesh(
      gl,
      list.map((s) => points[s.slug].at),
    );
    setTrip();
    wake();
  };

  setStops(stops);
  trip.snap();
  new ResizeObserver(resize).observe(canvas);
  resize();
  draw();
  document.fonts?.ready.then(() => {
    for (const tag of Object.values(tags)) tag.w = 0;
    wake();
  });

  return { go, orbit, setStops };
};
