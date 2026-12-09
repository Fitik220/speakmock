import s from './MetricTile.module.css';

export function MetricTile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className={s.tile}>
      <span className={s.label}>{label}</span>
      <span className={s.value}>{value}</span>
      <span className={s.hint}>{hint}</span>
    </div>
  );
}
