import { useEffect, useRef, useState } from 'react';
import { INITIAL_PARAMS, type StarParams } from '../gpu/params';
import { StarRenderer } from '../gpu/StarRenderer';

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
  const [params, setParams] = useState<StarParams>(INITIAL_PARAMS);
  const config = useRef<StarParams>(INITIAL_PARAMS);

  useEffect(() => {
    config.current = params;
  }, [params]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: StarRenderer | null = null;
    try {
      renderer = new StarRenderer(canvas, () => config.current);
      renderer.start();
    } catch (error) {
      console.error(error);
    }
    return () => {
      renderer?.dispose();
    };
  }, []);

  const update = (key: keyof StarParams, value: number) => {
    setParams((previous) => ({ ...previous, [key]: value }));
  };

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
            <Slider
              label="Rotation"
              value={params.rotationRate}
              min={0}
              max={360}
              step={1}
              display={`${params.rotationRate}°/s`}
              onChange={(value) => update('rotationRate', value)}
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
          <section className="control-group" aria-label="Liquid Glass">
            <h2 className="group-title">Liquid Glass</h2>
            <Slider
              label="Center X"
              value={params.lensX}
              min={-100}
              max={100}
              step={1}
              display={`${params.lensX} px`}
              onChange={(value) => update('lensX', value)}
            />
            <Slider
              label="Center Y"
              value={params.lensY}
              min={-100}
              max={100}
              step={1}
              display={`${params.lensY} px`}
              onChange={(value) => update('lensY', value)}
            />
            <Slider
              label="Size"
              value={params.lensSize}
              min={0}
              max={400}
              step={1}
              display={`${params.lensSize}%`}
              onChange={(value) => update('lensSize', value)}
            />
            <Slider
              label="Bevel"
              value={params.lensBevel}
              min={0}
              max={80}
              step={1}
              display={`${params.lensBevel} px`}
              onChange={(value) => update('lensBevel', value)}
            />
            <Slider
              label="Refraction"
              value={params.lensRefraction}
              min={0}
              max={200}
              step={1}
              display={`${params.lensRefraction} px`}
              onChange={(value) => update('lensRefraction', value)}
            />
            <Slider
              label="Falloff"
              value={params.lensFalloff}
              min={0}
              max={4}
              step={0.1}
              display={params.lensFalloff.toFixed(1)}
              onChange={(value) => update('lensFalloff', value)}
            />
            <Slider
              label="Dispersion"
              value={params.lensDispersion}
              min={0}
              max={0.5}
              step={0.01}
              display={`${Math.round(params.lensDispersion * 100)}%`}
              onChange={(value) => update('lensDispersion', value)}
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
