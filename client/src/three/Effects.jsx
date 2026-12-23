// Post-processing for capable devices: soft ambient occlusion (contact shadows where walls meet the
// ground), a bloom that makes lit windows, neon and lamps glow, clean edges and a light vignette.
// Portrait photos add a real lens blur behind the subject.
import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { EffectComposer, N8AO, Bloom, SMAA, Vignette, DepthOfField } from '@react-three/postprocessing';
import { cityNight } from './CityDecor.jsx';
import { useStore } from '../store.js';

/** Lets the in-game camera take pictures with the effects on. */
export const composerHook = { render: null };

export function Effects({ interiorDark = false }) {
  const bloom = useRef();
  const composer = useRef();
  const portrait = useStore((s) => s.portrait);
  useEffect(() => {
    composerHook.render = () => { if (!composer.current) return false; composer.current.render(0); return true; };
    return () => { composerHook.render = null; };
  }, []);
  useFrame(() => {
    const b = bloom.current;
    if (!b) return;
    const night = interiorDark ? 1 : cityNight.v;
    b.intensity = 0.22 + night * 0.85;
    b.luminanceMaterial.threshold = 0.92 - night * 0.3;
  });
  return (
    // A new key per mode: removing the blur from a live composer leaves its depth buffer broken.
    <EffectComposer key={portrait ? 'portrait' : 'street'} ref={composer} multisampling={0} enableNormalPass={false}>
      <N8AO halfRes aoRadius={2.4} intensity={2.4} distanceFalloff={1} quality="performance" color="#1a1410" />
      {portrait ? <DepthOfField target={portrait} focusRange={0.012} bokehScale={5} height={720} /> : <></>}
      <Bloom ref={bloom} mipmapBlur intensity={0.25} luminanceThreshold={0.9} luminanceSmoothing={0.2} radius={0.7} />
      <Vignette offset={0.25} darkness={0.42} />
      <SMAA />
    </EffectComposer>
  );
}
