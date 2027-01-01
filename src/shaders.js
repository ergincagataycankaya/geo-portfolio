/* GLSL for the scene. Light comes from the upper left, as on printed relief maps. */

const head = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

const view = `
uniform vec3 uView; // x and y scale, camera distance
uniform mat3 uTurn;
uniform vec3 uOffset;
uniform float uSize;
vec4 project(vec3 p) {
  float w = uView.z - p.z;
  return vec4(p.xy * uView.z * uView.xy, (w * 11.0 - 20.0) / 9.0, w); // near 1, far 10
}
`;

const paint = `
const vec3 LIGHT = vec3(-0.55, 0.62, 0.56);
const vec3 FOG = vec3(0.863, 0.898, 0.882);

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
// Low ground lichen, then straw, then heather, then pale tops.
vec3 tint(float t) {
  vec3 c = mix(vec3(0.60, 0.71, 0.56), vec3(0.73, 0.77, 0.58), smoothstep(0.0, 0.25, t));
  c = mix(c, vec3(0.88, 0.82, 0.64), smoothstep(0.2, 0.5, t));
  c = mix(c, vec3(0.78, 0.64, 0.68), smoothstep(0.48, 0.78, t));
  c = mix(c, vec3(0.95, 0.92, 0.92), smoothstep(0.78, 1.0, t));
  return mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))), 0.26);
}
// Soft wrapped light with cool shadows, closer to chalk than to plastic.
vec3 lit(vec3 colour, vec3 n, float shade) {
  float d = dot(n, normalize(LIGHT)) * 0.5 + 0.5;
  d = d * d * shade;
  return colour * mix(vec3(0.63, 0.67, 0.73), vec3(1.10, 1.08, 1.03), smoothstep(0.03, 0.8, d));
}
`;

const globeHeight = `
uniform sampler2D uMap;
const float PI = 3.14159265;
vec2 toMap(vec3 p) {
  return vec2(atan(p.x, p.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(p.y, -1.0, 1.0)) / PI);
}
// Below 110/255 is water, above 140/255 is land. See scripts/bake_terrain.py.
float landOf(float v) { return smoothstep(0.455, 0.525, v); }
float heightOf(float v) {
  float h = clamp((v - 0.549) / 0.451, 0.0, 1.0);
  return landOf(v) * (0.10 + h * (0.45 + 0.9 * h));
}
`;

export const globeVert = `${head}${view}${globeHeight}
layout(location = 0) in vec3 aPosition;
out vec3 vPoint;
out vec3 vView;
void main() {
  vPoint = aPosition;
  float h = heightOf(textureLod(uMap, toMap(aPosition), 0.0).r);
  vec3 p = uTurn * aPosition * (1.0 + 0.014 * h) * uSize + uOffset;
  vView = vec3(0.0, 0.0, uView.z) - p;
  gl_Position = project(p);
}`;

export const globeFrag = `${head}${paint}${globeHeight}
uniform mat3 uTurn;
uniform float uFade;
in vec3 vPoint;
in vec3 vView;
out vec4 colour;
void main() {
  vec3 p = normalize(vPoint);
  vec2 uv = toMap(p);
  vec2 px = 1.0 / vec2(textureSize(uMap, 0));
  float v = textureLod(uMap, uv, 0.0).r;
  float land = landOf(v);

  float c = max(0.15, sqrt(1.0 - p.y * p.y));
  float e = heightOf(textureLod(uMap, uv + vec2(px.x / c, 0.0), 0.0).r) - heightOf(textureLod(uMap, uv - vec2(px.x / c, 0.0), 0.0).r);
  float n = heightOf(textureLod(uMap, uv - vec2(0.0, px.y), 0.0).r) - heightOf(textureLod(uMap, uv + vec2(0.0, px.y), 0.0).r);
  vec3 east = normalize(vec3(p.z, 0.0, -p.x));
  vec3 north = cross(p, east);
  vec3 normal = normalize(p - (east * e + north * n) * 3.2);

  // The sea floor in flat steps, like stacked sheets of paper.
  float depth = clamp(v / 0.431, 0.0, 1.0) * 5.0;
  float sheet = floor(depth) + smoothstep(0.0, 0.10, fract(depth));
  vec3 sea = mix(vec3(0.56, 0.71, 0.74), vec3(0.79, 0.88, 0.86), clamp(sheet / 5.0, 0.0, 1.0));
  sea *= 1.0 - 0.05 * (1.0 - smoothstep(0.0, 0.35, fract(depth)));

  float h = clamp((v - 0.549) / 0.451, 0.0, 1.0);
  vec3 base = mix(sea, tint(h * 1.15), land);
  float grain = noise(p * 260.0) * 0.6 + noise(p * vec3(90.0, 300.0, 90.0)) * 0.4;
  base *= 0.93 + 0.14 * grain;

  vec3 result = lit(base, normalize(uTurn * normal), 1.0);
  // Haze towards the edge, and over the whole globe when it is in the background.
  float rim = 1.0 - clamp(dot(normalize(vView), normalize(uTurn * p)), 0.0, 1.0);
  result = mix(result, FOG, 0.55 * pow(rim, 3.0));
  result = mix(result, FOG, 0.45 * uFade);
  colour = vec4(result, 1.0);
}`;

const discHeight = `
uniform sampler2D uMap;
uniform float uRise;
// Cubic filtering: hides the 256 height steps of the 8-bit image.
float sampleHeight(vec2 p) {
  vec2 size = vec2(textureSize(uMap, 0));
  vec2 uv = vec2(p.x, -p.y) * 0.49 + 0.5;
  vec2 st = uv * size - 0.5;
  vec2 f = fract(st);
  vec2 i = st - f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / size;
  vec2 b = (i + 1.5 + w3 / g1) / size;
  return
    (textureLod(uMap, a, 0.0).r * g0.x + textureLod(uMap, vec2(b.x, a.y), 0.0).r * g1.x) * g0.y +
    (textureLod(uMap, vec2(a.x, b.y), 0.0).r * g0.x + textureLod(uMap, b, 0.0).r * g1.x) * g1.y;
}
`;

export const discVert = `${head}${view}${discHeight}
layout(location = 0) in vec3 aPosition;
out vec3 vPoint;
out float vWall;
void main() {
  float top = sampleHeight(aPosition.xy) * uRise;
  vec3 p = vec3(aPosition.xy, mix(top, -0.17, aPosition.z));
  vPoint = p;
  vWall = aPosition.z;
  gl_Position = project(uTurn * p * uSize + uOffset);
}`;

export const discFrag = `${head}${paint}${discHeight}
uniform mat3 uTurn;
uniform vec3 uRange; // lowest height, range and contour interval, in metres
in vec3 vPoint;
in float vWall;
out vec4 colour;
void main() {
  vec3 p = vPoint;
  float grain = noise(vec3(p.xy * 170.0, 1.0)) * 0.55 + noise(vec3(p.xy * vec2(60.0, 210.0), 4.0)) * 0.45;
  if (vWall > 0.0) {
    // The cut side: even layers, like the rings in a core.
    vec3 n = normalize(uTurn * vec3(p.xy, 0.0));
    float band = (p.z + 0.17) / 0.034 + 0.25 * noise(p * 7.0);
    vec3 base = mix(vec3(0.66, 0.55, 0.50), vec3(0.87, 0.79, 0.64), smoothstep(0.1, 0.9, fract(band)));
    base *= 0.92 + 0.16 * noise(vec3(atan(p.y, p.x) * 90.0, p.z * 420.0, 2.0));
    colour = vec4(lit(base, n, 0.95), 1.0);
    return;
  }
  float h = sampleHeight(p.xy);
  float d = 0.006;
  vec2 slope = vec2(
    sampleHeight(p.xy + vec2(d, 0.0)) - sampleHeight(p.xy - vec2(d, 0.0)),
    sampleHeight(p.xy + vec2(0.0, d)) - sampleHeight(p.xy - vec2(0.0, d))) * uRise / (2.0 * d);
  vec3 n = normalize(vec3(-slope * 1.5, 1.0));

  // Short march towards the light for soft shadows in the valleys.
  vec3 toLight = normalize(transpose(uTurn) * normalize(LIGHT));
  float shade = 1.0;
  for (int i = 1; i <= 7; i++) {
    vec3 q = vec3(p.xy, h * uRise) + toLight * 0.022 * float(i);
    if (dot(q.xy, q.xy) > 1.0) break;
    shade = min(shade, 1.0 - clamp((textureLod(uMap, vec2(q.x, -q.y) * 0.49 + 0.5, 0.0).r * uRise - q.z) * 9.0, 0.0, 0.45));
  }

  vec3 base = tint(0.04 + h * 0.9) * (0.92 + 0.16 * grain);
  float line = (uRange.x + h * uRange.y) / uRange.z;
  float width = fwidth(line);
  float contour = 1.0 - smoothstep(0.6, 1.5, abs(fract(line - 0.5) - 0.5) / max(width, 1e-5));
  contour *= 1.0 - smoothstep(0.25, 0.6, width);
  base = mix(base, vec3(0.36, 0.33, 0.33), 0.17 * contour);
  colour = vec4(lit(base, normalize(uTurn * n), shade), 1.0);
}`;

// The route (uBall.w = 0), pins (w > 0 is the radius) and pin stems (w < 0 is half the length).
export const solidVert = `${head}${view}
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aTrip;
uniform vec4 uBall;
out vec3 vNormal;
out float vTrip;
void main() {
  vec3 p = aPosition;
  vec3 n = aNormal;
  vTrip = aTrip;
  if (uBall.w != 0.0) {
    n = aPosition;
    vTrip = -1.0;
    p = uBall.xyz + aPosition * (uBall.w > 0.0 ? vec3(uBall.w) : vec3(0.008, 0.008, -uBall.w));
  }
  vNormal = uTurn * n;
  gl_Position = project(uTurn * p * uSize + uOffset);
}`;

export const solidFrag = `${head}${paint}
uniform float uTrip;
uniform float uFade;
in vec3 vNormal;
in float vTrip;
out vec4 colour;
void main() {
  vec3 base = vTrip <= uTrip + 0.001 ? vec3(0.50, 0.25, 0.42) : vec3(0.66, 0.73, 0.70);
  vec3 result = lit(base, normalize(vNormal), 1.0);
  colour = vec4(mix(result, FOG, 0.25 * uFade), 1.0);
}`;

export const shadowVert = `${head}${view}
layout(location = 0) in vec3 aPosition;
out vec2 vPoint;
void main() {
  vPoint = aPosition.xy * 1.25;
  gl_Position = project(uTurn * vec3(vPoint, -0.34) * uSize + uOffset);
}`;

export const shadowFrag = `${head}
uniform float uFade;
in vec2 vPoint;
out vec4 colour;
void main() {
  float a = 0.42 * (1.0 - smoothstep(0.55, 1.08, length(vPoint))) * uFade;
  colour = vec4(vec3(0.14, 0.26, 0.25) * a, a);
}`;
