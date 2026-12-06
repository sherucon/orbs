import type { StarParams } from './params';
import {
  blurFragment,
  compositeFragment,
  displaceFragment,
  fullscreenVertex,
  glowBrightFragment,
  starFragment,
  starVertex,
} from './shaders';

const SEED = 17.31;
const DEG_TO_RAD = Math.PI / 180;
// The whole effect is authored in this fixed design space. The canvas
// drawing buffer is fixed too, so page zoom/DPR/viewport changes only scale
// the finished bundle and never alter its internal optics.
const BUNDLE_CSS = 640;
const BUNDLE_PX = 1280;
const BUNDLE_DPR = BUNDLE_PX / BUNDLE_CSS;
const STAR_OUTER = 45;
const GLOW_RADIUS_FACTOR = 2.0;
const GLOW_THRESHOLD = 0.10;
const GLOW_GAIN = 2.6;
const LENS_LAYER_FACTOR = 8.0;

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  size: number;
}

interface MsaaTarget {
  fbo: WebGLFramebuffer;
  rbo: WebGLRenderbuffer;
  size: number;
}

interface Program {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7 + SEED) * 43758.5453123;
  return s - Math.floor(s);
}

function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash1(i) * (1 - u) + hash1(i + 1) * u;
}

export class StarRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;
  private readonly getParams: () => StarParams;
  private readonly quadVao: WebGLVertexArrayObject;
  private readonly starVao: WebGLVertexArrayObject;
  private readonly starVbo: WebGLBuffer;
  private readonly starData = new Float32Array(1024);
  private readonly starProgram: Program;
  private readonly displaceProgram: Program;
  private readonly blurProgram: Program;
  private readonly glowProgram: Program;
  private readonly compositeProgram: Program;
  private readonly msaaSamples: number;

  private starTarget: Target | null = null;
  private pingA: Target | null = null;
  private pingB: Target | null = null;
  private glowCore: Target | null = null;
  private glowTight: Target | null = null;
  private glowWide: Target | null = null;
  private msaa: MsaaTarget | null = null;
  private useMsaa = false;
  private regionSize = 0;

  private raf = 0;
  private disposed = false;
  private readonly startTime = performance.now();
  private rotation = -0.14;
  private lastFrameTime = -1;

  constructor(canvas: HTMLCanvasElement, getParams: () => StarParams) {
    this.canvas = canvas;
    this.getParams = getParams;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is required for the GPU star renderer.');
    this.gl = gl;

    this.msaaSamples = Math.min(
      4,
      Math.max(1, Number(gl.getParameter(gl.MAX_SAMPLES)) || 1),
    );

    const quadVao = gl.createVertexArray();
    const starVao = gl.createVertexArray();
    const starVbo = gl.createBuffer();
    if (!quadVao || !starVao || !starVbo) {
      throw new Error('Unable to create GPU geometry.');
    }
    this.quadVao = quadVao;
    this.starVao = starVao;
    this.starVbo = starVbo;

    gl.bindVertexArray(this.starVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.starData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.starProgram = this.createProgram(starVertex, starFragment, [
      'uRegionPx',
      'uAngle',
      'uDpr',
      'uOuter',
      'uStarOffsetPx',
    ]);
    this.displaceProgram = this.createProgram(fullscreenVertex, displaceFragment, [
      'uSrc',
      'uRegionPx',
      'uDpr',
      'uOuterCss',
      'uTime',
      'uDispCss',
      'uSizeCss',
      'uOctaves',
      'uEvolution',
      'uPinning',
      'uOffsetCss',
      'uDirectionRad',
    ]);
    this.blurProgram = this.createProgram(fullscreenVertex, blurFragment, [
      'uSrc',
      'uStep',
      'uRadius',
    ]);
    this.glowProgram = this.createProgram(fullscreenVertex, glowBrightFragment, [
      'uSrc',
      'uThreshold',
      'uGain',
    ]);
    this.compositeProgram = this.createProgram(fullscreenVertex, compositeFragment, [
      'uBase',
      'uGlowCore',
      'uGlowWide',
      'uRegionPx',
      'uCenterCss',
      'uDpr',
      'uLensCenterCss',
      'uLensRadiusCss',
      'uLensBevelCss',
      'uLensRefractionCss',
      'uLensFalloff',
      'uLensDispersion',
      'uLensSpec',
    ]);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
  }

  start(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    const gl = this.gl;
    gl.deleteProgram(this.starProgram.program);
    gl.deleteProgram(this.displaceProgram.program);
    gl.deleteProgram(this.blurProgram.program);
    gl.deleteProgram(this.glowProgram.program);
    gl.deleteProgram(this.compositeProgram.program);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteVertexArray(this.starVao);
    gl.deleteBuffer(this.starVbo);
    this.disposeRenderTargets();
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.render((now - this.startTime) / 1000, this.getParams());
    this.raf = requestAnimationFrame(this.frame);
  };

  private render(time: number, params: StarParams): void {
    const gl = this.gl;
    const canvas = this.canvas;
    const dpr = BUNDLE_DPR;
    const pxW = BUNDLE_PX;
    const pxH = BUNDLE_PX;
    const cssW = BUNDLE_CSS;
    const cssH = BUNDLE_CSS;
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const outer = STAR_OUTER;
    const wiggleX =
      (noise1(time * params.frequency + 42.1) - 0.5) * 0.7 +
      (noise1(time * params.frequency * 2.3 + 17.3) - 0.5) * 0.3;
    const wiggleY =
      (noise1(time * params.frequency * 1.15 + 8.9) - 0.5) * 0.7 +
      (noise1(time * params.frequency * 2.5 + 31.7) - 0.5) * 0.3;
    const starOffsetX = wiggleX * 2 * outer * params.amplitude;
    const starOffsetY = wiggleY * 2 * outer * params.amplitude;

    if (this.lastFrameTime >= 0) {
      const dt = Math.min(0.1, Math.max(0, time - this.lastFrameTime));
      this.rotation += dt * params.rotationRate * DEG_TO_RAD;
    }
    this.lastFrameTime = time;
    const angle = this.rotation;

    const dispCss = params.displacement * (params.amount / 100);
    const blurRadiusCss = (params.blur / 100) * outer * 0.7;
    const glowRadiusCss = outer * GLOW_RADIUS_FACTOR;
    this.ensureBundle();

    const star = this.starTarget;
    const pingA = this.pingA;
    const pingB = this.pingB;
    const glowCore = this.glowCore;
    const glowTight = this.glowTight;
    const glowWide = this.glowWide;
    if (!star || !pingA || !pingB || !glowCore || !glowTight || !glowWide) return;
    const size = this.regionSize;

    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);

    if (this.useMsaa && this.msaa) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa.fbo);
      gl.viewport(0, 0, size, size);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawStar(time, outer, angle, dpr, size, starOffsetX, starOffsetY);

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, star.fbo);
      gl.blitFramebuffer(
        0,
        0,
        size,
        size,
        0,
        0,
        size,
        size,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST,
      );
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, star.fbo);
      gl.viewport(0, 0, size, size);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawStar(time, outer, angle, dpr, size, starOffsetX, starOffsetY);
    }

    let current: Target = star;
    if (dispCss > 0.01) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, pingA.fbo);
      gl.viewport(0, 0, size, size);
      gl.useProgram(this.displaceProgram.program);
      this.bindTexture(star.tex, 0);
      gl.uniform1i(this.displaceProgram.u.uSrc, 0);
      gl.uniform2f(this.displaceProgram.u.uRegionPx, size, size);
      gl.uniform1f(this.displaceProgram.u.uDpr, dpr);
      gl.uniform1f(this.displaceProgram.u.uOuterCss, outer);
      gl.uniform1f(this.displaceProgram.u.uTime, time);
      gl.uniform1f(this.displaceProgram.u.uDispCss, dispCss);
      gl.uniform1f(this.displaceProgram.u.uSizeCss, params.size);
      gl.uniform1i(
        this.displaceProgram.u.uOctaves,
        Math.max(1, Math.min(6, Math.round(params.complexity))),
      );
      gl.uniform1f(this.displaceProgram.u.uEvolution, params.evolution);
      gl.uniform1f(this.displaceProgram.u.uPinning, params.pinning);
      gl.uniform1f(this.displaceProgram.u.uOffsetCss, params.offset);
      gl.uniform1f(this.displaceProgram.u.uDirectionRad, params.direction * DEG_TO_RAD);
      this.drawFullscreen();
      current = pingA;
    }

    const blurRadius = Math.round(blurRadiusCss * dpr);
    if (blurRadius >= 1) {
      let read = current;
      let write = read === pingA ? pingB : pingA;
      const radius = Math.min(blurRadius, Math.floor(size / 2));
      for (let iteration = 0; iteration < 2; iteration++) {
        this.blurPass(read, write, true, size, radius);
        [read, write] = [write, read];
        this.blurPass(read, write, false, size, radius);
        [read, write] = [write, read];
      }
      current = read;
    }

    // Deep Glow: threshold the processed star, then blur it at quarter
    // resolution into a wide halo. The halo is low frequency, so this is
    // visually equivalent to a full-resolution blur at a fraction of the cost.
    const glowSize = glowCore.size;
    gl.bindFramebuffer(gl.FRAMEBUFFER, glowCore.fbo);
    gl.viewport(0, 0, glowSize, glowSize);
    gl.useProgram(this.glowProgram.program);
    this.bindTexture(current.tex, 0);
    gl.uniform1i(this.glowProgram.u.uSrc, 0);
    gl.uniform1f(this.glowProgram.u.uThreshold, GLOW_THRESHOLD);
    gl.uniform1f(this.glowProgram.u.uGain, GLOW_GAIN);
    this.drawFullscreen();

    const glowRadius = Math.min(
      Math.max(1, Math.round((glowRadiusCss * dpr * glowSize) / size)),
      Math.floor(glowSize / 2),
    );
    this.blurPass(glowCore, glowTight, true, glowSize, glowRadius);
    this.blurPass(glowTight, glowWide, false, glowSize, glowRadius);
    this.blurPass(glowWide, glowTight, true, glowSize, glowRadius);
    this.blurPass(glowTight, glowWide, false, glowSize, glowRadius);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pxW, pxH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.compositeProgram.program);
    this.bindTexture(current.tex, 0);
    this.bindTexture(glowCore.tex, 1);
    this.bindTexture(glowWide.tex, 2);
    gl.uniform1i(this.compositeProgram.u.uBase, 0);
    gl.uniform1i(this.compositeProgram.u.uGlowCore, 1);
    gl.uniform1i(this.compositeProgram.u.uGlowWide, 2);
    gl.uniform2f(this.compositeProgram.u.uRegionPx, size, size);
    gl.uniform2f(this.compositeProgram.u.uCenterCss, cssW * 0.5, cssH * 0.5);
    gl.uniform1f(this.compositeProgram.u.uDpr, dpr);
    // The glass is fixed in the bundle; the star is translated inside the
    // bundle by the positional wiggle before the effects are applied.
    gl.uniform2f(
      this.compositeProgram.u.uLensCenterCss,
      params.lensX,
      params.lensY,
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensRadiusCss,
      (params.lensSize / 100) * (outer * LENS_LAYER_FACTOR * 0.5),
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensBevelCss,
      params.lensBevel,
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensRefractionCss,
      params.lensRefraction,
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensFalloff,
      params.lensFalloff,
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensDispersion,
      params.lensDispersion,
    );
    gl.uniform1f(this.compositeProgram.u.uLensSpec, 0.85);
    this.drawFullscreen();
    gl.bindVertexArray(null);
  }

  private drawStar(
    time: number,
    outer: number,
    angle: number,
    dpr: number,
    size: number,
    offsetX: number,
    offsetY: number,
  ): void {
    const gl = this.gl;
    const count = this.buildStarGeometry(time, outer);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.starData.subarray(0, count * 2));

    gl.useProgram(this.starProgram.program);
    gl.bindVertexArray(this.starVao);
    gl.uniform2f(this.starProgram.u.uRegionPx, size, size);
    gl.uniform1f(this.starProgram.u.uAngle, angle);
    gl.uniform1f(this.starProgram.u.uDpr, dpr);
    gl.uniform1f(this.starProgram.u.uOuter, outer);
    gl.uniform2f(this.starProgram.u.uStarOffsetPx, offsetX * dpr, -offsetY * dpr);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, count);
    gl.bindVertexArray(null);
  }

  private blurPass(
    source: Target,
    destination: Target,
    horizontal: boolean,
    size: number,
    radius: number,
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, destination.fbo);
    gl.viewport(0, 0, size, size);
    gl.useProgram(this.blurProgram.program);
    this.bindTexture(source.tex, 0);
    gl.uniform1i(this.blurProgram.u.uSrc, 0);
    gl.uniform2f(
      this.blurProgram.u.uStep,
      horizontal ? 1 / size : 0,
      horizontal ? 0 : 1 / size,
    );
    gl.uniform1i(this.blurProgram.u.uRadius, radius);
    this.drawFullscreen();
  }

  private drawFullscreen(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private buildStarGeometry(time: number, outer: number): number {
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i < 10; i++) {
      const baseAngle = -Math.PI / 2 + (i * Math.PI) / 5;
      const baseRadius = i % 2 === 0 ? outer : outer * 0.405;
      const radius = baseRadius * (1 + (noise1(time * 0.9 + i * 3.7) - 0.5) * 0.1);
      const angle = baseAngle + (noise1(time * 0.8 + i * 7.1 + 11) - 0.5) * 0.045;
      points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }

    const data = this.starData;
    let index = 0;
    data[index++] = 0;
    data[index++] = 0;

    const subdiv = 7;
    let firstX = 0;
    let firstY = 0;
    for (let i = 0; i < 10; i++) {
      const a = points[i];
      const b = points[(i + 1) % 10];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;

      for (let j = 0; j < subdiv; j++) {
        const u = j / subdiv;
        const envelope = Math.pow(Math.sin(Math.PI * u), 1.2);
        const t = (i + u) / 10;
        const wiggle =
          noise1(t * 9 + time * 1.1 + i * 1.3) +
          noise1(t * 19 - time * 0.85) * 0.5 -
          0.75;
        const offset = wiggle * outer * 0.09 * envelope;
        const x = a.x + dx * u + nx * offset;
        const y = a.y + dy * u + ny * offset;
        if (i === 0 && j === 0) {
          firstX = x;
          firstY = y;
        }
        data[index++] = x;
        data[index++] = -y;
      }
    }
    data[index++] = firstX;
    data[index++] = -firstY;
    return index / 2;
  }

  private ensureBundle(): void {
    if (this.starTarget) return;

    const size = BUNDLE_PX;
    this.disposeRenderTargets();
    this.regionSize = size;
    this.starTarget = this.createTarget(size);
    this.pingA = this.createTarget(size);
    this.pingB = this.createTarget(size);
    const glowSize = Math.max(32, Math.ceil(size / 4));
    this.glowCore = this.createTarget(glowSize);
    this.glowTight = this.createTarget(glowSize);
    this.glowWide = this.createTarget(glowSize);
    this.msaa = this.msaaSamples >= 2 ? this.createMsaa(size) : null;
    this.useMsaa = this.msaa !== null;
  }

  private createTarget(size: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Unable to create a GPU texture.');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('Unable to create a GPU framebuffer.');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      throw new Error(`GPU framebuffer incomplete: 0x${status.toString(16)}`);
    }
    return { fbo, tex, size };
  }

  private createMsaa(size: number): MsaaTarget | null {
    const gl = this.gl;
    const rbo = gl.createRenderbuffer();
    if (!rbo) return null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.msaaSamples, gl.RGBA8, size, size);

    const fbo = gl.createFramebuffer();
    if (!fbo) {
      gl.deleteRenderbuffer(rbo);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rbo);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteRenderbuffer(rbo);
      return null;
    }
    return { fbo, rbo, size };
  }

  private disposeRenderTargets(): void {
    const gl = this.gl;
    if (this.msaa) {
      gl.deleteFramebuffer(this.msaa.fbo);
      gl.deleteRenderbuffer(this.msaa.rbo);
      this.msaa = null;
    }
    for (const target of [
      this.starTarget,
      this.pingA,
      this.pingB,
      this.glowCore,
      this.glowTight,
      this.glowWide,
    ]) {
      if (!target) continue;
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    this.starTarget = null;
    this.pingA = null;
    this.pingB = null;
    this.glowCore = null;
    this.glowTight = null;
    this.glowWide = null;
    this.regionSize = 0;
    this.useMsaa = false;
  }

  private createProgram(
    vertexSource: string,
    fragmentSource: string,
    uniformNames: string[],
  ): Program {
    const gl = this.gl;
    const vertex = this.compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragment = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) throw new Error('Unable to create a GPU program.');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`GPU program link failed: ${log ?? 'unknown error'}`);
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) {
      u[name] = gl.getUniformLocation(program, name);
    }
    return { program, u };
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Unable to create a GPU shader.');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`GPU shader compile failed: ${log ?? 'unknown error'}`);
    }
    return shader;
  }

  private bindTexture(texture: WebGLTexture, unit: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }
}
