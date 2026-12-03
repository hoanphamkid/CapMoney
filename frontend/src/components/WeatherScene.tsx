import type { CSSProperties } from 'react';
import type { WeatherEffect } from '../constants/appearance';
import './weather-scene.css';

const elementsPerEffect: Record<Exclude<WeatherEffect, 'off'>, number> = {
  clouds: 3, snow: 26, sun: 1, rain: 23, fog: 3, stars: 20, leaves: 14, rainbow: 1,
};

export function WeatherScene({ effect, preview = false }: { effect: WeatherEffect; preview?: boolean }) {
  if (effect === 'off') return null;
  const count = elementsPerEffect[effect];
  return (
    <div className={preview ? 'cm-weather-preview' : 'cm-weather-overlay'} data-weather={effect} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} style={{
          '--weather-x': `${(index * 43 + 11) % 100}%`,
          '--weather-y': `${8 + (index * 31) % 82}%`,
          '--weather-size': `${2 + (index * 5) % 7}px`,
          '--weather-phase': `${-(index * 1.97 + 2)}s`,
          '--weather-pace': `${1 + (index * 3) % 5}s`,
        } as CSSProperties} />
      ))}
    </div>
  );
}
