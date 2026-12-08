export const fullscreenVertex = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const starVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aLocal;
uniform vec2 uRegionPx;
uniform float uAngle;
uniform float uDpr;
uniform vec2 uStarOffsetPx;
out vec2 vLocal;
void main() {
  vLocal = aLocal;
  float c = cos(uAngle);
  float s = sin(uAngle);
  vec2 rotated = vec2(c * aLocal.x - s * aLocal.y, s * aLocal.x + c * aLocal.y);
  vec2 px = uRegionPx * 0.5 + uStarOffsetPx + rotated * uDpr;
  gl_Position = vec4(px / uRegionPx * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const starFragment = `#version 300 es
precision highp float;
in vec2 vLocal;
uniform float uOuter;
out vec4 fragColor;

vec3 gradient(float t) {
  vec3 c0 = vec3(1.0, 0.2, 0.690196);
  vec3 c1 = vec3(1.0, 0.039216, 0.270588);
  vec3 c2 = vec3(1.0, 0.176471, 0.0);
  vec3 c3 = vec3(1.0, 0.415686, 0.0);
  vec3 c4 = vec3(1.0, 0.760784, 0.101961);
  vec3 c5 = vec3(1.0, 0.874510, 0.360784);
  vec3 c6 = vec3(1.0, 0.247059, 0.588235);
  vec3 c7 = vec3(0.141176, 0.090196, 1.0);
  if (t < 0.24) return mix(c0, c1, t / 0.24);
  if (t < 0.50) return mix(c1, c2, (t - 0.24) / 0.26);
  if (t < 0.68) return mix(c2, c3, (t - 0.50) / 0.18);
  if (t < 0.83) return mix(c3, c4, (t - 0.68) / 0.15);
  if (t < 0.92) return mix(c4, c5, (t - 0.83) / 0.09);
  if (t < 0.97) return mix(c5, c6, (t - 0.92) / 0.05);
  return mix(c6, c7, (t - 0.97) / 0.03);
}

void main() {
  float t = clamp((vLocal.x / (uOuter * 0.951)) * 0.5 + 0.5, 0.0, 1.0);
  fragColor = vec4(gradient(t), 1.0);
}
`;

export const fieldFragment = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
uniform float uTime;
uniform float uRegionCss;
uniform float uSizeCss;
uniform float uOffsetCss;
uniform float uDirectionRad;
uniform float uEvolution;
uniform int uOctaves;
out vec4 fragColor;

uint hashU(uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}

float rand3(ivec3 p, uint seed) {
  uint h = uint(p.x + 32768) * 374761393u
         + uint(p.y + 32768) * 668265263u
         + uint(p.z + 32768) * 1440662683u
         + seed * 1013904223u;
  return float(hashU(h)) * 2.3283064365386963e-10;
}

float valueNoise3(vec3 p, uint seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = rand3(i, seed);
  float n100 = rand3(i + ivec3(1, 0, 0), seed);
  float n010 = rand3(i + ivec3(0, 1, 0), seed);
  float n110 = rand3(i + ivec3(1, 1, 0), seed);
  float n001 = rand3(i + ivec3(0, 0, 1), seed);
  float n101 = rand3(i + ivec3(1, 0, 1), seed);
  float n011 = rand3(i + ivec3(0, 1, 1), seed);
  float n111 = rand3(i + ivec3(1, 1, 1), seed);
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

float fbm3(vec3 p, int octaves, uint seed) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int o = 0; o < octaves; o++) {
    sum += valueNoise3(p, seed + uint(o) * 131u) * amp;
    norm += amp;
    p = p * 2.03 + vec3(17.13, -9.7, 4.1);
    amp *= 0.5;
  }
  return sum / max(norm, 1e-6);
}

void main() {
  vec2 local = (vUv - 0.5) * uRegionCss;
  float c = cos(uDirectionRad);
  float s = sin(uDirectionRad);
  float invSize = 1.0 / max(uSizeCss, 2.0);
  vec2 field = local * invSize + (uOffsetCss * invSize) * vec2(c, s);
  float nz = uTime * uEvolution + 19.7;
  float f1 = fbm3(vec3(field, nz), uOctaves, 17u);
  float f2 = fbm3(vec3(field + vec2(13.7, -8.1), nz + 4.2), uOctaves, 73u);
  fragColor = vec4(f1, f2, 0.0, 1.0);
}
`;

export const displaceFragment = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uField;
uniform vec2 uRegionPx;
uniform float uDpr;
uniform float uOuterCss;
uniform float uDispCss;
uniform float uPinning;
uniform float uDirectionRad;
out vec4 fragColor;

void main() {
  vec4 field = texture(uField, vUv);
  float c = cos(uDirectionRad);
  float s = sin(uDirectionRad);
  vec2 disp = vec2(field.r * 2.0 - 1.0, field.g * 2.0 - 1.0);
  disp = vec2(disp.x * c - disp.y * s, disp.x * s + disp.y * c);

  vec2 local = (vUv - 0.5) * (uRegionPx.x / uDpr);
  float radial = min(1.0, length(local) / max(uOuterCss * 1.15, 1.0));
  float pinned = 1.0 - smoothstep(0.0, 1.0, radial);
  disp *= uDispCss * (1.0 - (uPinning / 100.0) * pinned);

  vec2 sampleUv = vUv + disp * uDpr / uRegionPx;
  if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
    fragColor = vec4(0.0);
    return;
  }
  fragColor = texture(uSrc, sampleUv);
}
`;

export const blurFragment = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uStep;
uniform int uRadius;
out vec4 fragColor;

void main() {
  int radius = max(uRadius, 0);
  if (radius == 0) {
    fragColor = texture(uSrc, vUv);
    return;
  }
  // One bilinear fetch covers a pair of adjacent taps, so an even radius
  // reproduces the same box average with half the texture samples.
  vec4 sum = texture(uSrc, vUv);
  if ((radius & 1) == 1) {
    for (int i = -radius; i <= radius; i++) {
      sum += texture(uSrc, vUv + uStep * float(i));
    }
  } else {
    for (int i = 0; i < radius / 2; i++) {
      float o = float(radius) - 0.5 - float(2 * i);
      sum += 2.0 * (texture(uSrc, vUv + uStep * o) + texture(uSrc, vUv - uStep * o));
    }
  }
  fragColor = sum / float(radius * 2 + 1);
}
`;

export const glowBrightFragment = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform float uThreshold;
uniform float uGain;
out vec4 fragColor;
void main() {
  vec4 c = texture(uSrc, vUv);
  float luma = max(c.r, max(c.g, c.b));
  float knee = smoothstep(uThreshold, uThreshold + 0.35, luma);
  fragColor = c * (knee * uGain);
}
`;

export const compositeFragment = `#version 300 es
precision highp float;

uniform sampler2D uBase;
uniform sampler2D uGlowCore;
uniform sampler2D uGlowWide;
uniform vec2 uRegionPx;
uniform vec2 uCenterCss;
uniform float uDpr;
uniform vec2 uLensCenterCss;
uniform float uLensRadiusCss;
uniform float uLensBevelCss;
uniform float uLensRefractionCss;
uniform float uLensFalloff;
uniform float uLensDispersion;
uniform float uLensSpec;
out vec4 fragColor;

vec4 combined(vec2 uv) {
  vec4 base = texture(uBase, uv);
  vec4 core = texture(uGlowCore, uv);
  vec4 wide = texture(uGlowWide, uv);
  vec4 result = base;
  result.rgb += core.rgb * 0.65 + wide.rgb * 2.40;
  result.a = clamp(base.a + core.a * 0.65 + wide.a * 2.40, 0.0, 1.0);
  return result;
}

void main() {
  float regionCss = uRegionPx.x / uDpr;
  vec2 screenCss = gl_FragCoord.xy / uDpr;
  vec2 regionUv = (screenCss - (uCenterCss - vec2(regionCss * 0.5))) / regionCss;
  if (regionUv.x < 0.0 || regionUv.x > 1.0 || regionUv.y < 0.0 || regionUv.y > 1.0) {
    discard;
  }

  vec4 surface = combined(regionUv);

  // Soften the last few CSS units of the frame so a cropped gallery card
  // never shows the edge of the wide glow as a rectangle.
  float edgeFade = 1.0 - smoothstep(0.80, 1.0, length(regionUv - 0.5) * 2.0);

  // Coordinates in CSS pixels. p / the lens center are y-up; the UI's
  // Center Y is a screen offset, so it is flipped here.
  vec2 p = (regionUv - 0.5) * regionCss;
  vec2 center = vec2(uLensCenterCss.x, -uLensCenterCss.y);
  vec2 lp = p - center;
  float dist = length(lp);
  float radius = max(uLensRadiusCss, 1.0);
  float d = dist - radius;

  if (d > 0.75) {
    fragColor = surface * edgeFade;
    return;
  }

  float cov = clamp(0.5 - d / 1.5, 0.0, 1.0);
  vec2 n = lp / max(dist, 1e-4);

  // Liquid Glass thickness profile. t = 0 at the rim, 1 at the inner edge
  // of the bevel. The inverse-power profile piles the bend against the rim.
  float bevel = max(uLensBevelCss, 1.0);
  float t = clamp(-d / bevel, 0.0, 1.0);
  float slope;
  if (uLensFalloff > 0.001) {
    float gB = pow(5.0, -uLensFalloff);
    slope = (pow(1.0 + 4.0 * t, -uLensFalloff) - gB) / (1.0 - gB);
  } else {
    slope = (1.0 - t) * (1.0 - t);
  }

  vec3 glass = surface.rgb;
  float glassAlpha = surface.a;
  if (slope > 0.001) {
    float dispersion = uLensDispersion * slope;
    vec2 offset = -n * (uLensRefractionCss * slope);
    vec2 uvG = clamp(regionUv + offset / regionCss, 0.0, 1.0);
    vec2 uvR = clamp(regionUv + offset * (1.0 - dispersion) / regionCss, 0.0, 1.0);
    vec2 uvB = clamp(regionUv + offset * (1.0 + dispersion) / regionCss, 0.0, 1.0);
    vec4 g = combined(uvG);
    vec4 r = combined(uvR);
    vec4 b = combined(uvB);
    glass = vec3(r.r, g.g, b.b);
    glassAlpha = g.a;
  }

  // Rim highlight: the same SDF normal drives two symmetric lobes. The
  // upper-left lobe also gets a short inner glow.
  vec2 lightDir = normalize(vec2(-0.866, 0.5));
  float facing = dot(n, lightDir);
  float lobeF = pow(max(facing, 0.0), 4.5);
  float lobeB = pow(max(-facing, 0.0), 4.5);

  float bandW = clamp(bevel * 0.3, 2.0, 6.0);
  float glowIn = clamp((-d - 1.0) / 2.0, 0.0, 1.0);
  float glow = glowIn * pow(clamp(1.0 - (-d - 3.0) / bandW, 0.0, 1.0), 1.5) * cov;
  float hair = clamp(1.0 - abs(d + 1.0) / 2.0, 0.0, 1.0) * cov;
  float spec = (hair * 0.70 * (lobeF + lobeB) + glow * 0.10 * lobeF) * uLensSpec;

  glass += vec3(spec);
  glassAlpha = clamp(glassAlpha + spec, 0.0, 1.0);

  vec3 finalRgb = mix(surface.rgb, glass, cov);
  float finalAlpha = mix(surface.a, glassAlpha, cov);
  fragColor = vec4(clamp(finalRgb, 0.0, 1.0), clamp(finalAlpha, 0.0, 1.0)) * edgeFade;
}
`;
