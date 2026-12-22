import {
  Banknote,
  Briefcase,
  Car,
  CreditCard,
  Gamepad2,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  PiggyBank,
  Receipt,
  ShoppingBag,
  Smartphone,
  Tag,
  TrendingUp,
  Utensils,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export const ICON_MAP: Record<string, LucideIcon> = {
  Utensils,
  Car,
  Zap,
  ShoppingBag,
  HeartPulse,
  Gamepad2,
  GraduationCap,
  Briefcase,
  Laptop,
  TrendingUp,
  Banknote,
  Landmark,
  Smartphone,
  CreditCard,
  Receipt,
  Wallet,
  PiggyBank,
  Home,
  Tag,
};

export const AVAILABLE_ICON_NAMES = Object.keys(ICON_MAP);

export function IconBadge({
  name,
  color = '#2563eb',
  size = 'md',
}: {
  name: string;
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  const Icon = ICON_MAP[name] ?? Tag;
  const dims =
    size === 'xs'
      ? 'h-5 w-5 rounded-[5px]'
      : size === 'sm'
        ? 'h-7 w-7 rounded-md'
        : size === 'lg'
          ? 'h-10 w-10 rounded-lg'
          : 'h-8 w-8 rounded-lg';
  const iconSize = size === 'xs' ? 12 : size === 'sm' ? 14 : size === 'lg' ? 18 : 15;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border ${dims}`}
      style={{
        backgroundColor: `${color}0f`,
        borderColor: `${color}26`,
        color,
      }}
    >
      <Icon size={iconSize} strokeWidth={1.9} />
    </span>
  );
}
