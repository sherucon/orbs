import { useEffect, useRef, useState } from 'react';

const SEED = 17.31;
const ROTATION_SPEED = Math.PI / 2;
const DEG_TO_RAD = Math.PI / 180;

interface Params {
    amplitude: number;
    frequency: number;
    blur: number;
    displacement: number;
    amount: number;
    size: number;
    complexity: number;
    evolution: number;
    pinning: number;
    offset: number;
    direction: number;
}

const INITIAL_PARAMS: Params = {
    amplitude: 0.2,
    frequency: 4,
    blur: 11,
    displacement: 38,
    amount: 100,
    size: 14,
    complexity: 1,
    evolution: 0,
    pinning: 70,
    offset: -5,
    direction: 0,
};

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

function hash3(x: number, y: number, z: number, seed: number): number {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
    h = Math.imul(h ^ Math.imul(seed, 1013904223), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) * 2.3283064365386963e-10;
}

function smoothstep01(t: number): number {
    return t * t * (3 - 2 * t);
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const ux = smoothstep01(x - ix);
    const uy = smoothstep01(y - iy);
    const uz = smoothstep01(z - iz);

    const n000 = hash3(ix, iy, iz, seed);
    const n100 = hash3(ix + 1, iy, iz, seed);
    const n010 = hash3(ix, iy + 1, iz, seed);
    const n110 = hash3(ix + 1, iy + 1, iz, seed);
    const n001 = hash3(ix, iy, iz + 1, seed);
    const n101 = hash3(ix + 1, iy, iz + 1, seed);
    const n011 = hash3(ix, iy + 1, iz + 1, seed);
    const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

    const nx00 = n000 + (n100 - n000) * ux;
    const nx10 = n010 + (n110 - n010) * ux;
    const nx01 = n001 + (n101 - n001) * ux;
    const nx11 = n011 + (n111 - n011) * ux;
    const nxy0 = nx00 + (nx10 - nx00) * uy;
    const nxy1 = nx01 + (nx11 - nx01) * uy;
    return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3(x: number, y: number, z: number, octaves: number, seed: number): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
        sum += valueNoise3(x, y, z, seed + o * 131) * amp;
        norm += amp;
        x = x * 2.03 + 17.13;
        y = y * 2.01 - 9.7;
        z = z * 2.06 + 4.1;
        amp *= 0.5;
    }
    return sum / norm;
}

/** One separable box pass; premultiplied RGBA is expected. */
function boxBlurPass(
    src: Uint8ClampedArray,
    dst: Uint8ClampedArray,
    width: number,
    height: number,
    radius: number,
    horizontal: boolean,
): void {
    const window = radius * 2 + 1;
    const lines = horizontal ? height : width;
    const lineLength = horizontal ? width : height;
    const step = horizontal ? 4 : width * 4;

    for (let line = 0; line < lines; line++) {
        const base = horizontal ? line * width * 4 : line * 4;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;

        for (let k = -radius; k <= radius; k++) {
            if (k < 0 || k >= lineLength) continue;
            const i = base + k * step;
            sr += src[i];
            sg += src[i + 1];
            sb += src[i + 2];
            sa += src[i + 3];
        }

        for (let x = 0; x < lineLength; x++) {
            const o = base + x * step;
            dst[o] = sr / window;
            dst[o + 1] = sg / window;
            dst[o + 2] = sb / window;
            dst[o + 3] = sa / window;

            const leaving = x - radius;
            if (leaving >= 0) {
                const j = base + leaving * step;
                sr -= src[j];
                sg -= src[j + 1];
                sb -= src[j + 2];
                sa -= src[j + 3];
            }
            const entering = x + radius + 1;
            if (entering < lineLength) {
                const j = base + entering * step;
                sr += src[j];
                sg += src[j + 1];
                sb += src[j + 2];
                sa += src[j + 3];
            }
        }
    }
}

function Slider(props: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    display: string;
    onChange: (value: number) => void;
}) {
    return (
        <label className="control">
            <span className="control-label">{props.label}</span>
            <input
                type="range"
                min={props.min}
                max={props.max}
                step={props.step}
                value={props.value}
                onChange={(event) => props.onChange(Number(event.target.value))}
            />
            <output className="control-value">{props.display}</output>
        </label>
    );
}

export default function EnergyStar() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [params, setParams] = useState<Params>(INITIAL_PARAMS);
    const config = useRef<Params>(INITIAL_PARAMS);

    useEffect(() => {
        config.current = params;
    }, [params]);

    const update = (key: keyof Params, value: number) => {
        setParams((previous) => ({ ...previous, [key]: value }));
    };

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        let raf = 0;
        const start = performance.now();
        let blurA: Uint8ClampedArray | null = null;
        let blurB: Uint8ClampedArray | null = null;
        let fieldX: Float32Array | null = null;
        let fieldY: Float32Array | null = null;

        const ensureBuffers = (n: number) => {
            if (!blurA || blurA.length < n) {
                blurA = new Uint8ClampedArray(n);
                blurB = new Uint8ClampedArray(n);
            }
            return [blurA, blurB!];
        };

        const ensureFields = (n: number) => {
            if (!fieldX || fieldX.length < n) {
                fieldX = new Float32Array(n);
                fieldY = new Float32Array(n);
            }
            return [fieldX, fieldY!];
        };

        const processRegion = (
            image: ImageData,
            regionX: number,
            regionY: number,
            blurRadius: number,
            time: number,
            cx: number,
            cy: number,
            outer: number,
            dpr: number,
        ) => {
            const { displacement, amount, size, complexity, evolution, pinning, offset, direction } =
                config.current;
            const width = image.width;
            const height = image.height;
            const n = image.data.length;
            const [a, b] = ensureBuffers(n);

            // Premultiply so transparent pixels do not darken the warped/blurred color.
            for (let i = 0; i < n; i += 4) {
                const alpha = image.data[i + 3] / 255;
                a[i] = image.data[i] * alpha;
                a[i + 1] = image.data[i + 1] * alpha;
                a[i + 2] = image.data[i + 2] * alpha;
                a[i + 3] = image.data[i + 3];
            }

            const dispCss = displacement * (amount / 100);
            const warpActive = dispCss > 0.01;
            let source = a;

            if (warpActive) {
                const gridStep = Math.max(
                    3,
                    Math.min(
                        10,
                        Math.round((size * dpr) / 6),
                        Math.ceil(Math.max(width, height) / 64),
                    ),
                );
                const cols = Math.ceil((width - 1) / gridStep) + 1;
                const rows = Math.ceil((height - 1) / gridStep) + 1;
                const [dxField, dyField] = ensureFields(cols * rows);
                const octaves = Math.max(1, Math.min(6, Math.round(complexity)));
                const inverseSize = 1 / Math.max(size, 2);
                const angle = direction * DEG_TO_RAD;
                const cosA = Math.cos(angle);
                const sinA = Math.sin(angle);
                const offX = offset * inverseSize * cosA;
                const offY = offset * inverseSize * sinA;
                const nz = time * evolution + 19.7;
                const pinAmount = pinning / 100;

                for (let gy = 0; gy < rows; gy++) {
                    const py = (regionY + gy * gridStep) / dpr - cy;
                    for (let gx = 0; gx < cols; gx++) {
                        const px = (regionX + gx * gridStep) / dpr - cx;
                        const nx = px * inverseSize + offX;
                        const ny = py * inverseSize + offY;
                        const f1 = fbm3(nx, ny, nz, octaves, 17);
                        const f2 = fbm3(nx + 13.7, ny - 8.1, nz + 4.2, octaves, 73);
                        const vx = (f1 - 0.5) * 2;
                        const vy = (f2 - 0.5) * 2;
                        const rx = vx * cosA - vy * sinA;
                        const ry = vx * sinA + vy * cosA;

                        const radial = Math.min(1, Math.hypot(px, py) / Math.max(outer * 1.15, 1));
                        const pinned = 1 - smoothstep01(radial);
                        const factor = 1 - pinAmount * pinned;

                        const index = gy * cols + gx;
                        dxField[index] = rx * dispCss * factor * dpr;
                        dyField[index] = ry * dispCss * factor * dpr;
                    }
                }

                for (let y = 0; y < height; y++) {
                    const gy = y / gridStep;
                    const gy0 = Math.floor(gy);
                    const gy1 = Math.min(gy0 + 1, rows - 1);
                    const ty = gy - gy0;
                    for (let x = 0; x < width; x++) {
                        const gx = x / gridStep;
                        const gx0 = Math.floor(gx);
                        const gx1 = Math.min(gx0 + 1, cols - 1);
                        const tx = gx - gx0;
                        const f00 = gy0 * cols + gx0;
                        const f10 = gy0 * cols + gx1;
                        const f01 = gy1 * cols + gx0;
                        const f11 = gy1 * cols + gx1;
                        const dx =
                            (dxField[f00] * (1 - tx) + dxField[f10] * tx) * (1 - ty) +
                            (dxField[f01] * (1 - tx) + dxField[f11] * tx) * ty;
                        const dy =
                            (dyField[f00] * (1 - tx) + dyField[f10] * tx) * (1 - ty) +
                            (dyField[f01] * (1 - tx) + dyField[f11] * tx) * ty;

                        const o = (y * width + x) * 4;
                        const sx = x + dx;
                        const sy = y + dy;
                        if (sx < 0 || sy < 0 || sx >= width - 1 || sy >= height - 1) {
                            b[o] = 0;
                            b[o + 1] = 0;
                            b[o + 2] = 0;
                            b[o + 3] = 0;
                            continue;
                        }

                        const ix = Math.floor(sx);
                        const iy = Math.floor(sy);
                        const fx = sx - ix;
                        const fy = sy - iy;
                        const i00 = (iy * width + ix) * 4;
                        const i10 = i00 + 4;
                        const i01 = i00 + width * 4;
                        const i11 = i01 + 4;
                        const w00 = (1 - fx) * (1 - fy);
                        const w10 = fx * (1 - fy);
                        const w01 = (1 - fx) * fy;
                        const w11 = fx * fy;
                        b[o] = a[i00] * w00 + a[i10] * w10 + a[i01] * w01 + a[i11] * w11;
                        b[o + 1] =
                            a[i00 + 1] * w00 + a[i10 + 1] * w10 + a[i01 + 1] * w01 + a[i11 + 1] * w11;
                        b[o + 2] =
                            a[i00 + 2] * w00 + a[i10 + 2] * w10 + a[i01 + 2] * w01 + a[i11 + 2] * w11;
                        b[o + 3] =
                            a[i00 + 3] * w00 + a[i10 + 3] * w10 + a[i01 + 3] * w01 + a[i11 + 3] * w11;
                    }
                }
                source = b;
            }

            if (blurRadius >= 1) {
                if (source === a) {
                    boxBlurPass(a, b, width, height, blurRadius, true);
                    boxBlurPass(b, a, width, height, blurRadius, false);
                    boxBlurPass(a, b, width, height, blurRadius, true);
                    boxBlurPass(b, a, width, height, blurRadius, false);
                    source = a;
                } else {
                    boxBlurPass(b, a, width, height, blurRadius, true);
                    boxBlurPass(a, b, width, height, blurRadius, false);
                    boxBlurPass(b, a, width, height, blurRadius, true);
                    boxBlurPass(a, b, width, height, blurRadius, false);
                    source = b;
                }
            }

            for (let i = 0; i < n; i += 4) {
                const alpha = source[i + 3] / 255;
                image.data[i] = alpha > 0 ? source[i] / alpha : 0;
                image.data[i + 1] = alpha > 0 ? source[i + 1] / alpha : 0;
                image.data[i + 2] = alpha > 0 ? source[i + 2] / alpha : 0;
                image.data[i + 3] = source[i + 3];
            }
        };

        const draw = (now: number) => {
            const time = (now - start) / 1000;
            const cfg = config.current;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = canvas.clientWidth;
            const h = canvas.clientHeight;
            if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);

            const outer = Math.min(w, h) * 0.05;
            const wiggleX =
                (noise1(time * cfg.frequency + 42.1) - 0.5) * 0.7 +
                (noise1(time * cfg.frequency * 2.3 + 17.3) - 0.5) * 0.3;
            const wiggleY =
                (noise1(time * cfg.frequency * 1.15 + 8.9) - 0.5) * 0.7 +
                (noise1(time * cfg.frequency * 2.5 + 31.7) - 0.5) * 0.3;
            const cx = w / 2 + wiggleX * 2 * outer * cfg.amplitude;
            const cy = h / 2 + wiggleY * 2 * outer * cfg.amplitude;
            const rotation = -0.14 + time * ROTATION_SPEED;

            const starPoints: { x: number; y: number }[] = [];
            for (let i = 0; i < 10; i++) {
                const baseAngle = -Math.PI / 2 + (i * Math.PI) / 5;
                const baseRadius = i % 2 === 0 ? outer : outer * 0.405;
                const radius = baseRadius * (1 + (noise1(time * 0.9 + i * 3.7) - 0.5) * 0.1);
                const angle = baseAngle + (noise1(time * 0.8 + i * 7.1 + 11) - 0.5) * 0.045;
                starPoints.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
            }

            const subdiv = 7;
            const outline: { x: number; y: number }[] = [];
            for (let i = 0; i < 10; i++) {
                const a = starPoints[i];
                const b = starPoints[(i + 1) % 10];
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
                        noise1(t * 9 + time * 1.1 + i * 1.3) + noise1(t * 19 - time * 0.85) * 0.5 - 0.75;
                    const offset = wiggle * outer * 0.09 * envelope;
                    outline.push({
                        x: a.x + dx * u + nx * offset,
                        y: a.y + dy * u + ny * offset,
                    });
                }
            }

            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rotation);

            ctx.beginPath();
            ctx.moveTo(outline[0].x, outline[0].y);
            for (let i = 1; i < outline.length; i++) {
                ctx.lineTo(outline[i].x, outline[i].y);
            }
            ctx.closePath();

            const gradient = ctx.createLinearGradient(-outer * 0.951, 0, outer * 0.951, 0);
            gradient.addColorStop(0, '#ff33b0');
            gradient.addColorStop(0.24, '#ff0a45');
            gradient.addColorStop(0.5, '#ff2d00');
            gradient.addColorStop(0.68, '#ff6a00');
            gradient.addColorStop(0.83, '#ffc21a');
            gradient.addColorStop(0.92, '#ffdf5c');
            gradient.addColorStop(0.97, '#ff3f96');
            gradient.addColorStop(1, '#2417ff');

            ctx.fillStyle = gradient;
            ctx.fill();
            ctx.restore();

            const blurCss = (cfg.blur / 100) * outer * 0.7;
            const blurRadius = Math.round(blurCss * dpr);
            const dispCss = cfg.displacement * (cfg.amount / 100);

            if (blurRadius >= 1 || dispCss > 0.01) {
                const half = Math.ceil(
                    (outer * 1.45 + 2) * dpr + dispCss * 1.6 * dpr + blurRadius * 2 + 4,
                );
                const x0 = Math.max(0, Math.floor(cx * dpr - half));
                const y0 = Math.max(0, Math.floor(cy * dpr - half));
                const x1 = Math.min(canvas.width, Math.ceil(cx * dpr + half));
                const y1 = Math.min(canvas.height, Math.ceil(cy * dpr + half));
                const rw = x1 - x0;
                const rh = y1 - y0;
                if (rw > 2 && rh > 2) {
                    const image = ctx.getImageData(x0, y0, rw, rh);
                    processRegion(image, x0, y0, blurRadius, time, cx, cy, outer, dpr);
                    ctx.putImageData(image, x0, y0);
                }
            }

            raf = requestAnimationFrame(draw);
        };

        raf = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(raf);
    }, []);

    return (
        <>
            <canvas ref={canvasRef} className="star-canvas" aria-label="Wiggling gradient star" />
            <div className="controls" role="group" aria-label="Star animation controls">
                <div className="control-column">
                    <section className="control-group" aria-label="Motion">
                        <h2 className="group-title">Motion</h2>
                        <Slider
                            label="Amplitude"
                            value={params.amplitude}
                            min={0}
                            max={0.25}
                            step={0.005}
                            display={`${Math.round(params.amplitude * 100)}%`}
                            onChange={(value) => update('amplitude', value)}
                        />
                        <Slider
                            label="Frequency"
                            value={params.frequency}
                            min={0}
                            max={8}
                            step={0.1}
                            display={`${params.frequency.toFixed(1)} Hz`}
                            onChange={(value) => update('frequency', value)}
                        />
                    </section>
                    <section className="control-group" aria-label="Blur">
                        <h2 className="group-title">Blur</h2>
                        <Slider
                            label="Intensity"
                            value={params.blur}
                            min={0}
                            max={100}
                            step={1}
                            display={`${params.blur}%`}
                            onChange={(value) => update('blur', value)}
                        />
                    </section>
                </div>

                <section className="control-group turbulence" aria-label="Turbulent Displace">
                    <h2 className="group-title">Turbulent Displace</h2>
                    <div className="control-grid">
                        <Slider
                            label="Displacement"
                            value={params.displacement}
                            min={0}
                            max={100}
                            step={0.5}
                            display={`${params.displacement.toFixed(0)} px`}
                            onChange={(value) => update('displacement', value)}
                        />
                        <Slider
                            label="Amount"
                            value={params.amount}
                            min={0}
                            max={100}
                            step={1}
                            display={`${params.amount}%`}
                            onChange={(value) => update('amount', value)}
                        />
                        <Slider
                            label="Size"
                            value={params.size}
                            min={2}
                            max={80}
                            step={1}
                            display={`${params.size} px`}
                            onChange={(value) => update('size', value)}
                        />
                        <Slider
                            label="Complexity"
                            value={params.complexity}
                            min={1}
                            max={6}
                            step={1}
                            display={`${params.complexity}`}
                            onChange={(value) => update('complexity', value)}
                        />
                        <Slider
                            label="Evolution"
                            value={params.evolution}
                            min={0}
                            max={2}
                            step={0.05}
                            display={`${params.evolution.toFixed(2)}/s`}
                            onChange={(value) => update('evolution', value)}
                        />
                        <Slider
                            label="Pinning"
                            value={params.pinning}
                            min={0}
                            max={100}
                            step={1}
                            display={`${params.pinning}%`}
                            onChange={(value) => update('pinning', value)}
                        />
                        <Slider
                            label="Offset"
                            value={params.offset}
                            min={-100}
                            max={100}
                            step={1}
                            display={`${params.offset} px`}
                            onChange={(value) => update('offset', value)}
                        />
                        <Slider
                            label="Direction"
                            value={params.direction}
                            min={0}
                            max={360}
                            step={1}
                            display={`${params.direction}°`}
                            onChange={(value) => update('direction', value)}
                        />
                    </div>
                </section>
            </div>
        </>
    );
}
