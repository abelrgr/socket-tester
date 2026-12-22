import type { ButtonHTMLAttributes } from 'react';

const LOOKS = {
  plain: 'border border-line bg-panel px-3 py-[7px] hover:bg-raised',
  primary: 'bg-sent text-on-sent px-[18px] py-2 font-semibold hover:brightness-110',
  danger: 'border border-bad text-bad bg-panel px-3 py-[7px] hover:bg-raised',
  quiet: 'px-2 py-1.5 hover:bg-raised',
} as const;
export type Look = keyof typeof LOOKS;

/** Shared with links that look like buttons. */
export const buttonClass = (look: Look = 'plain', extra = '') =>
  `inline-flex items-center justify-center gap-2 rounded-md whitespace-nowrap no-underline ${LOOKS[look]} ${extra}`;

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look };

export function Button({ look = 'plain', className = '', type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={buttonClass(look, className)} {...props} />;
}
