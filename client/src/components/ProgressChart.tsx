// Bands over time. Full tests are joined by lines; a single-part test is a
// separate hollow dot (overall only). Every series has its own marker shape,
// so it can be told apart without colour.
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HistoryTest } from '@shared/index';
import { CRITERIA, formatDay, MODE_NAME } from '../engine/history';
import s from './ProgressChart.module.css';

type Key = 'overall' | 'FC' | 'LR' | 'GRA' | 'PR';
type Shape = 'circle' | 'triangle' | 'square' | 'diamond' | 'cross';

const SERIES: { key: Key; name: string; color: string; shape: Shape }[] = [
  { key: 'overall', name: 'Overall', color: 'var(--c-accent)', shape: 'circle' },
  ...(
    [
      ['FC', 'var(--c-success)', 'triangle'],
      ['LR', 'var(--c-chart-amber)', 'square'],
      ['GRA', 'var(--c-accent-ink)', 'diamond'],
      ['PR', 'var(--c-scale-mid)', 'cross'],
    ] as const
  ).map(([key, color, shape]) => ({ key, name: CRITERIA[key], color, shape })),
];

const PATH: Record<Exclude<Shape, 'circle'>, string> = {
  triangle: 'M0,-6 L5.5,4 L-5.5,4 Z',
  square: 'M-4.5,-4.5 H4.5 V4.5 H-4.5 Z',
  diamond: 'M0,-6 L6,0 L0,6 L-6,0 Z',
  cross: 'M-4,-4 L4,4 M4,-4 L-4,4',
};

function Marker({ shape, color, hollow }: { shape: Shape; color: string; hollow?: boolean }) {
  if (shape === 'cross') {
    // A white edge under the strokes keeps it readable on top of other lines.
    return (
      <>
        <path d={PATH.cross} stroke="var(--c-surface)" strokeWidth={6} strokeLinecap="round" />
        <path d={PATH.cross} stroke={color} strokeWidth={3} strokeLinecap="round" />
      </>
    );
  }
  const look = hollow
    ? { fill: 'var(--c-surface)', stroke: color, strokeWidth: 2 }
    : { fill: color, stroke: 'var(--c-surface)', strokeWidth: 2 };
  return shape === 'circle' ? <circle r={6} {...look} /> : <path d={PATH[shape]} {...look} />;
}

type Point = { i: number; test: HistoryTest; single?: number } & Partial<Record<Key, number>>;
type DotProps = { cx?: number; cy?: number; value?: unknown; index?: number; payload?: Point };

/** Bands are whole numbers and often equal: such markers stand side by side. */
const SPREAD_PX = 14;
function spread(key: Key, p: Point, shown: typeof SERIES): number {
  const same = shown.filter((x) => p[x.key] === p[key]);
  return (same.findIndex((x) => x.key === key) - (same.length - 1) / 2) * SPREAD_PX;
}

const dot = (look: { shape: Shape; color: string; hollow?: boolean }, dx?: (p: Point) => number) =>
  function Dot({ cx, cy, value, index, payload }: DotProps) {
    if (typeof value !== 'number' || cx === undefined || cy === undefined) return <g key={index} />;
    const x = cx + (dx && payload ? dx(payload) : 0);
    return (
      <g key={index} transform={`translate(${x},${cy})`}>
        <Marker {...look} />
      </g>
    );
  };

function Tip({ point, shown }: { point: Point; shown: typeof SERIES }) {
  const single = point.single !== undefined;
  return (
    <div className={s.tip}>
      <span className={s.tipTitle}>
        {formatDay(point.test.startedAt)} · {MODE_NAME[point.test.mode]}
      </span>
      {single ? (
        <span className={s.tipRow}>
          <Swatch shape="circle" color="var(--c-accent)" hollow />
          Overall <strong>{point.single?.toFixed(1)}</strong>
        </span>
      ) : (
        shown.map((x) => (
          <span key={x.key} className={s.tipRow}>
            <Swatch shape={x.shape} color={x.color} />
            {x.name}
            <strong>{x.key === 'overall' ? point.overall?.toFixed(1) : point[x.key]}</strong>
          </span>
        ))
      )}
    </div>
  );
}

const Swatch = (p: { shape: Shape; color: string; hollow?: boolean }) => (
  <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
    <Marker {...p} />
  </svg>
);

/** `tests`: scored ones, oldest first. */
export default function ProgressChart({ tests }: { tests: HistoryTest[] }) {
  const [hidden, setHidden] = useState<Key[]>([]);
  const shown = SERIES.filter((x) => !hidden.includes(x.key));
  const data = tests.map((test, i): Point => {
    if (test.mode !== 'full') return { i, test, single: test.overall ?? undefined };
    return { i, test, overall: test.overall ?? undefined, ...test.criteria };
  });
  const singles = data.some((p) => p.single !== undefined);
  const full = data.some((p) => p.overall !== undefined);

  const values = data.flatMap((p) =>
    [p.single, ...SERIES.map((x) => p[x.key])].filter((v) => v !== undefined),
  );
  const min = Math.max(0, Math.floor(Math.min(...values)) - 1);
  const max = Math.min(9, Math.ceil(Math.max(...values)) + 1);
  // Several tests on one day: the date is written once.
  const days = data.filter(
    (p, i) => !i || formatDay(p.test.startedAt) !== formatDay(data[i - 1].test.startedAt),
  );

  const toggle = (key: Key) =>
    setHidden((h) => (h.includes(key) ? h.filter((k) => k !== key) : [...h, key]));

  return (
    <div className={s.wrap}>
      <div className={s.legend} role="group" aria-label="Lines on the chart">
        {full &&
          SERIES.map((x) => (
            <button
              key={x.key}
              type="button"
              className={s.item}
              aria-pressed={!hidden.includes(x.key)}
              onClick={() => toggle(x.key)}
            >
              <Swatch shape={x.shape} color={x.color} />
              {x.name}
            </button>
          ))}
        {singles && (
          <span className={s.note}>
            <Swatch shape="circle" color="var(--c-accent)" hollow />
            One part only (overall)
          </span>
        )}
      </div>
      <div
        className={s.plot}
        role="img"
        aria-label="Bands over time. The same values are listed below."
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: -24 }}>
            <CartesianGrid vertical={false} stroke="var(--c-border)" />
            <XAxis
              dataKey="i"
              type="number"
              domain={data.length > 1 ? [-0.2, data.length - 0.8] : [-1, 1]}
              ticks={days.map((p) => p.i)}
              tickFormatter={(i: number) => formatDay(data[i]?.test.startedAt ?? '')}
              minTickGap={16}
              tickLine={false}
              axisLine={{ stroke: 'var(--c-border-input)' }}
              tick={{ fill: 'var(--c-text-2)', fontSize: 13 }}
              tickMargin={8}
            />
            <YAxis
              domain={[min, max]}
              ticks={Array.from({ length: max - min + 1 }, (_, i) => min + i)}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--c-text-2)', fontSize: 13 }}
            />
            <Tooltip
              cursor={{ stroke: 'var(--c-border-input)' }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as Point | undefined;
                return active && point ? <Tip point={point} shown={shown} /> : null;
              }}
            />
            {/* Overall is drawn last, on top. */}
            {[...shown].reverse().map((x) => (
              <Line
                key={x.key}
                dataKey={x.key}
                stroke={x.color}
                strokeWidth={x.key === 'overall' ? 3 : 2}
                connectNulls
                isAnimationActive={false}
                dot={dot(x, (p) => spread(x.key, p, shown))}
                activeDot={false}
              />
            ))}
            {singles && (
              <Line
                dataKey="single"
                stroke="none"
                isAnimationActive={false}
                dot={dot({ shape: 'circle', color: 'var(--c-accent)', hollow: true })}
                activeDot={false}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
