export type UIVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
export type UISize = 'xs' | 'sm' | 'md' | 'lg';
export type UIAlign = 'left' | 'center' | 'right';

export const UI_VARIANT = {
  PRIMARY: 'primary',
  SECONDARY: 'secondary',
  GHOST: 'ghost',
  DANGER: 'danger',
  SUCCESS: 'success',
} as const;

export const UI_SIZE = {
  XS: 'xs',
  SM: 'sm',
  MD: 'md',
  LG: 'lg',
} as const;

export const UI_ALIGN = {
  LEFT: 'left',
  CENTER: 'center',
  RIGHT: 'right',
} as const;

export const UI_VARIANTS: UIVariant[] = Object.values(UI_VARIANT);
export const UI_SIZES: UISize[] = Object.values(UI_SIZE);
