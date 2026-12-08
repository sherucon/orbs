import type { StarParams } from './params';
import {
  blurFragment,
  compositeFragment,
  displaceFragment,
  fieldFragment,
  fullscreenVertex,
  glowBrightFragment,
  starFragment,
  starVertex,
} from './shaders';

const SEED = 17.31;
const DEG_TO_RAD = Math.PI / 180;
// Wall-clock epoch so an orb resumes its phase when it scrolls back into view.
const EPOCH = performance.now();

// One independent orb. Optics stay in the original CSS-unit design space;
// only the framed region shrinks so a gallery card crops in on the orb. The
// canvas is fixed at 384px, the effect runs at 192px, and every target is
// reused each frame.
const FRAME_CSS = 240;
const CANVAS_SIZE = 384;
const WORK_SIZE = 192;
const WORK_DPR = WORK_SIZE / FRAME_CSS;

const STAR_OUTER = 45;
const GLOW_RADIUS_FACTOR = 2.0;
const GLOW_THRESHOLD = 0.10;
const GLOW_GAIN = 2.6;
const FIELD_SIZE = 128;
const LENS_LAYER_FACTOR = 8.0;
const LENS_SPEC = 0.85;

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  size: number;
}

interface Program {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export interface StarRendererOptions {
  timeOffset?: number;
  rotationOffset?: number;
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
  private readonly timeOffset: number;
  private readonly quadVao: WebGLVertexArrayObject;
  private readonly starVao: WebGLVertexArrayObject;
  private readonly starVbo: WebGLBuffer;
  private readonly starData = new Float32Array(1024);

  private readonly starProgram: Program;
  private readonly displaceProgram: Program;
  private readonly fieldProgram: Program;
  private readonly blurProgram: Program;
  private readonly glowProgram: Program;
  private readonly compositeProgram: Program;

  private starTarget: Target | null = null;
  private pingA: Target | null = null;
  private glowCore: Target | null = null;
  private glowTight: Target | null = null;
  private glowWide: Target | null = null;
  private blurA: Target | null = null;
  private blurB: Target | null = null;
  private fieldTarget: Target | null = null;
  private size = 0;

  private raf = 0;
  private disposed = false;
  private frameIndex = 0;
  private readonly startTime = EPOCH;
  private rotation: number;
  private lastFrameTime = -1;

  constructor(
    canvas: HTMLCanvasElement,
    getParams: () => StarParams,
    options: StarRendererOptions = {},
  ) {
    this.canvas = canvas;
    this.getParams = getParams;
    this.timeOffset = options.timeOffset ?? 0;
    this.rotation =
      (options.rotationOffset ?? -0.14) +
      ((performance.now() - EPOCH) / 1000) * getParams().rotationRate * DEG_TO_RAD;

    canvas.width = CANVAS_SIZE;
    canvas.height = CANVAS_SIZE;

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
      'uField',
      'uRegionPx',
      'uDpr',
      'uOuterCss',
      'uDispCss',
      'uPinning',
      'uDirectionRad',
    ]);
    this.fieldProgram = this.createProgram(fullscreenVertex, fieldFragment, [
      'uTime',
      'uRegionCss',
      'uSizeCss',
      'uOffsetCss',
      'uDirectionRad',
      'uEvolution',
      'uOctaves',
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

    this.ensureTargets();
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
    gl.deleteProgram(this.fieldProgram.program);
    gl.deleteProgram(this.blurProgram.program);
    gl.deleteProgram(this.glowProgram.program);
    gl.deleteProgram(this.compositeProgram.program);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteVertexArray(this.starVao);
    gl.deleteBuffer(this.starVbo);
    this.disposeTargets();
    // Free the context slot immediately; a gallery can outlive the browser's
    // context limit otherwise.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.render((now - this.startTime) / 1000, this.getParams());
    this.raf = requestAnimationFrame(this.frame);
  };

  private render(rawTime: number, params: StarParams): void {
    const gl = this.gl;
    const time = rawTime + this.timeOffset;
    this.frameIndex++;
    this.ensureTargets();

    const star = this.starTarget;
    const pingA = this.pingA;
    const glowCore = this.glowCore;
    const glowTight = this.glowTight;
    const glowWide = this.glowWide;
    const blurA = this.blurA;
    const blurB = this.blurB;
    const field = this.fieldTarget;
    if (
      !star ||
      !pingA ||
      !glowCore ||
      !glowTight ||
      !glowWide ||
      !blurA ||
      !blurB ||
      !field
    )
      return;
    const size = this.size;

    if (this.lastFrameTime >= 0) {
      const dt = Math.min(0.1, Math.max(0, rawTime - this.lastFrameTime));
      this.rotation += dt * params.rotationRate * DEG_TO_RAD;
    }
    this.lastFrameTime = rawTime;

    const outer = STAR_OUTER;
    const wiggleX =
      (noise1(time * params.frequency + 42.1) - 0.5) * 0.7 +
      (noise1(time * params.frequency * 2.3 + 17.3) - 0.5) * 0.3;
    const wiggleY =
      (noise1(time * params.frequency * 1.15 + 8.9) - 0.5) * 0.7 +
      (noise1(time * params.frequency * 2.5 + 31.7) - 0.5) * 0.3;
    const offsetX = wiggleX * 2 * outer * params.amplitude;
    const offsetY = wiggleY * 2 * outer * params.amplitude;

    const dispCss = params.displacement * (params.amount / 100);
    const blurRadius = Math.max(
      0,
      Math.round((params.blur / 100) * outer * 0.7 * WORK_DPR),
    );
    const glowRadiusCss = outer * GLOW_RADIUS_FACTOR;
    const glowSize = glowCore.size;
    const glowRadius = Math.min(
      Math.max(1, Math.round((glowRadiusCss * WORK_DPR * glowSize) / size)),
      Math.floor(glowSize / 2),
    );

    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, star.fbo);
    gl.viewport(0, 0, size, size);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawStar(time, outer, this.rotation, WORK_DPR, size, offsetX, offsetY);

    let current: Target = star;
    if (dispCss > 0.01) {
      const direction = params.direction * DEG_TO_RAD;
      const octaves = Math.max(1, Math.min(6, Math.round(params.complexity)));

      // One low-resolution noise field per orb, sampled by the warp. It
      // evolves slowly, so refreshing it every other frame is invisible.
      if ((this.frameIndex & 1) === 1) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, field.fbo);
        gl.viewport(0, 0, field.size, field.size);
        gl.useProgram(this.fieldProgram.program);
        gl.uniform1f(this.fieldProgram.u.uTime, time);
        gl.uniform1f(this.fieldProgram.u.uRegionCss, FRAME_CSS);
        gl.uniform1f(this.fieldProgram.u.uSizeCss, params.size);
        gl.uniform1f(this.fieldProgram.u.uOffsetCss, params.offset);
        gl.uniform1f(this.fieldProgram.u.uDirectionRad, direction);
        gl.uniform1f(this.fieldProgram.u.uEvolution, params.evolution);
        gl.uniform1i(this.fieldProgram.u.uOctaves, octaves);
        this.drawFullscreen();
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, pingA.fbo);
      gl.viewport(0, 0, size, size);
      gl.useProgram(this.displaceProgram.program);
      this.bindTexture(star.tex, 0);
      this.bindTexture(field.tex, 1);
      gl.uniform1i(this.displaceProgram.u.uSrc, 0);
      gl.uniform1i(this.displaceProgram.u.uField, 1);
      gl.uniform2f(this.displaceProgram.u.uRegionPx, size, size);
      gl.uniform1f(this.displaceProgram.u.uDpr, WORK_DPR);
      gl.uniform1f(this.displaceProgram.u.uOuterCss, outer);
      gl.uniform1f(this.displaceProgram.u.uDispCss, dispCss);
      gl.uniform1f(this.displaceProgram.u.uPinning, params.pinning);
      gl.uniform1f(this.displaceProgram.u.uDirectionRad, direction);
      this.drawFullscreen();
      current = pingA;
    }

    if (blurRadius >= 1) {
      const radius = Math.min(blurRadius, Math.floor(size / 2));
      this.blurPass(current, blurA, true, size, radius);
      this.blurPass(blurA, blurB, false, size, radius);
      current = blurB;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, glowCore.fbo);
    gl.viewport(0, 0, glowSize, glowSize);
    gl.useProgram(this.glowProgram.program);
    this.bindTexture(current.tex, 0);
    gl.uniform1i(this.glowProgram.u.uSrc, 0);
    gl.uniform1f(this.glowProgram.u.uThreshold, GLOW_THRESHOLD);
    gl.uniform1f(this.glowProgram.u.uGain, GLOW_GAIN);
    this.drawFullscreen();

    this.blurPass(glowCore, glowTight, true, glowSize, glowRadius);
    this.blurPass(glowTight, glowWide, false, glowSize, glowRadius);
    this.blurPass(glowWide, glowTight, true, glowSize, glowRadius);
    this.blurPass(glowTight, glowWide, false, glowSize, glowRadius);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.useProgram(this.compositeProgram.program);
    this.bindTexture(current.tex, 0);
    this.bindTexture(glowCore.tex, 1);
    this.bindTexture(glowWide.tex, 2);
    gl.uniform1i(this.compositeProgram.u.uBase, 0);
    gl.uniform1i(this.compositeProgram.u.uGlowCore, 1);
    gl.uniform1i(this.compositeProgram.u.uGlowWide, 2);
    gl.uniform2f(this.compositeProgram.u.uRegionPx, CANVAS_SIZE, CANVAS_SIZE);
    gl.uniform2f(
      this.compositeProgram.u.uCenterCss,
      FRAME_CSS * 0.5,
      FRAME_CSS * 0.5,
    );
    gl.uniform1f(this.compositeProgram.u.uDpr, CANVAS_SIZE / FRAME_CSS);
    gl.uniform2f(
      this.compositeProgram.u.uLensCenterCss,
      params.lensX,
      params.lensY,
    );
    gl.uniform1f(
      this.compositeProgram.u.uLensRadiusCss,
      (params.lensSize / 100) * (outer * LENS_LAYER_FACTOR * 0.5),
    );
    gl.uniform1f(this.compositeProgram.u.uLensBevelCss, params.lensBevel);
    gl.uniform1f(
      this.compositeProgram.u.uLensRefractionCss,
      params.lensRefraction,
    );
    gl.uniform1f(this.compositeProgram.u.uLensFalloff, params.lensFalloff);
    gl.uniform1f(
      this.compositeProgram.u.uLensDispersion,
      params.lensDispersion,
    );
    gl.uniform1f(this.compositeProgram.u.uLensSpec, LENS_SPEC);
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

  private ensureTargets(): void {
    if (this.starTarget) return;

    const size = WORK_SIZE;
    this.disposeTargets();
    this.size = size;
    this.starTarget = this.createTarget(size);
    this.pingA = this.createTarget(size);
    const glowSize = Math.max(32, Math.ceil(size / 6));
    this.glowCore = this.createTarget(glowSize);
    this.glowTight = this.createTarget(glowSize);
    this.glowWide = this.createTarget(glowSize);
    this.blurA = this.createTarget(size);
    this.blurB = this.createTarget(size);
    this.fieldTarget = this.createTarget(FIELD_SIZE);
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

  private disposeTargets(): void {
    const gl = this.gl;
    for (const target of [
      this.starTarget,
      this.pingA,
      this.glowCore,
      this.glowTight,
      this.glowWide,
      this.blurA,
      this.blurB,
      this.fieldTarget,
    ]) {
      if (!target) continue;
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    this.starTarget = null;
    this.pingA = null;
    this.glowCore = null;
    this.glowTight = null;
    this.glowWide = null;
    this.blurA = null;
    this.blurB = null;
    this.fieldTarget = null;
    this.size = 0;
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
