import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import s from './Button.module.css';

type Variant = 'primary' | 'dark' | 'outlineDark' | 'secondary';
type Size = 'md' | 'lg' | 'xl';

interface CommonProps {
  variant?: Variant;
  size?: Size;
  block?: boolean;
  className?: string;
  children: ReactNode;
}

const cls = ({ variant = 'primary', size = 'md', block, className }: CommonProps) =>
  [s.btn, s[size], s[variant], block ? s.block : '', className ?? ''].join(' ');

/** Button rendered as a router link. */
export function ButtonLink(props: CommonProps & { to: string }) {
  return (
    <Link to={props.to} className={cls(props)}>
      {props.children}
    </Link>
  );
}

export function Button({
  variant,
  size,
  block,
  className,
  children,
  ...rest
}: CommonProps & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cls({ variant, size, block, className, children })} {...rest}>
      {children}
    </button>
  );
}
