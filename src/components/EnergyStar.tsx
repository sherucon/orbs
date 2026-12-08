import { useEffect, useRef, useState } from 'react';
import { INITIAL_PARAMS, type StarParams } from '../gpu/params';
import { StarRenderer } from '../gpu/StarRenderer';

const ORB_COUNT = 24;

function OrbCard({ index }: { index: number }) {
  const cellRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(false);
  const params = useRef<StarParams>({ ...INITIAL_PARAMS });

  useEffect(() => {
    const cell = cellRef.current;
    if (!cell) return;
    const observer = new IntersectionObserver(
      (entries) => setActive(entries[0]?.isIntersecting ?? false),
      { threshold: 0.55 },
    );
    observer.observe(cell);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: StarRenderer | null = null;
    try {
      renderer = new StarRenderer(canvas, () => params.current, {
        timeOffset: index * 2.7 + 1.3,
        rotationOffset: -0.14 + index * 1.15,
      });
      renderer.start();
    } catch (error) {
      console.error(error);
    }
    return () => renderer?.dispose();
  }, [active, index]);

  return (
    <section className="orb-cell" ref={cellRef} aria-label={`Orb ${index + 1}`}>
      <div className="orb-square">
        {active && (
          <canvas
            ref={canvasRef}
            className="orb-canvas"
            aria-label={`Animated energy orb ${index + 1}`}
          />
        )}
      </div>
    </section>
  );
}

export default function EnergyStar() {
  const orbs = Array.from({ length: ORB_COUNT }, (_, index) => index);
  return (
    <div className="gallery">
      {orbs.map((index) => (
        <OrbCard key={index} index={index} />
      ))}
    </div>
  );
}
