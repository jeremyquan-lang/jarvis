import type { CSSProperties } from 'react';
import type { AssistantState } from '../types';

const TICKS = Array.from({ length: 72 }, (_, index) => ({
  angle: index * 5,
  major: index % 6 === 0,
}));

const BAR_HEIGHTS = [22, 34, 48, 60, 48, 34, 22];

const ARIA_LABELS: Record<AssistantState, string> = {
  idle: 'Start voice input',
  listening: 'Stop listening',
  thinking: 'Processing request',
  speaking: 'Interrupt voice and start listening',
};

type ReactorProps = {
  state: AssistantState;
  onClick: () => void;
};

export function Reactor({ state, onClick }: ReactorProps) {
  return (
    <button
      type="button"
      className="reactor-button"
      data-state={state}
      onClick={onClick}
      disabled={state === 'thinking'}
      aria-label={ARIA_LABELS[state]}
      title={ARIA_LABELS[state]}
    >
      <svg className="reactor-svg" viewBox="0 0 400 400" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="coreFill" cx="50%" cy="50%" r="50%">
            <stop offset="0%" className="stop-hot" />
            <stop offset="52%" className="stop-mid" />
            <stop offset="100%" className="stop-edge" />
          </radialGradient>
          <radialGradient id="coreGlint" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="200" cy="200" r="140" fill="url(#coreFill)" className="reactor-aura" />

        <g className="orbit orbit-tick">
          {TICKS.map(({ angle, major }, index) => (
            <line
              key={index}
              x1="200"
              y1={major ? '7' : '11'}
              x2="200"
              y2={major ? '18' : '15.5'}
              className={major ? 'tick tick-major' : 'tick'}
              transform={`rotate(${angle} 200 200)`}
            />
          ))}
        </g>

        <circle cx="200" cy="200" r="173" className="rail rail-outer" />

        <g className="orbit orbit-arc">
          <circle cx="200" cy="200" r="156" className="arc arc-main" />
          <circle cx="200" cy="200" r="156" className="arc arc-soft" />
          <circle cx="200" cy="44" r="4.5" className="arc-node" />
        </g>

        <g className="orbit orbit-reverse">
          <circle cx="200" cy="200" r="136" className="rail rail-dashed" />
          <circle cx="200" cy="200" r="136" className="arc arc-reverse-main" />
          <circle cx="200" cy="200" r="136" className="arc arc-reverse-soft" />
          <circle cx="200" cy="336" r="3.2" className="arc-node arc-node-soft" />
        </g>

        <circle cx="200" cy="200" r="118" className="rail rail-inner" />
        <circle cx="200" cy="200" r="106" fill="url(#coreFill)" className="core-aura" />
        <circle cx="200" cy="200" r="92" className="core-disc" />
        <circle cx="200" cy="200" r="80" className="core-rim" />
        <circle cx="200" cy="200" r="62" className="core-inner" />

        <g className="core-bars">
          {BAR_HEIGHTS.map((height, index) => (
            <rect
              key={index}
              x={170.5 + index * 9}
              y={200 - height / 2}
              width="5"
              height={height}
              rx="2.5"
              className="eq-bar"
              style={{ '--bar-delay': `${index * 0.11}s` } as CSSProperties}
            />
          ))}
        </g>

        <circle cx="166" cy="160" r="26" fill="url(#coreGlint)" className="core-glint" />
      </svg>
    </button>
  );
}
