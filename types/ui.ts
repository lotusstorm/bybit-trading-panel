export type UIVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
export type UISize = 'xs' | 'sm' | 'md' | 'lg';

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
