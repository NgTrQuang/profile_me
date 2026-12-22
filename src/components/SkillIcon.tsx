/** Skill icon — brand logo when one exists, otherwise a matching generic lucide icon.
 *  Both render in the same fixed box and use `currentColor`, so rows stay visually aligned. */

import {
  Activity,
  Plug,
  Database,
  Network,
  KeyRound,
  ShieldCheck,
  LockKeyhole,
  Lock,
  RefreshCw,
  Bot,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { BRAND_ICONS, type BrandIconKey } from '@/lib/brand-icons';
import type { GenericIconKey } from '@/lib/constants';

const GENERIC_ICONS: Record<GenericIconKey, LucideIcon> = {
  realtime: Activity,
  integration: Plug,
  database: Database,
  api: Network,
  otp: KeyRound,
  captcha: ShieldCheck,
  oauth: LockKeyhole,
  encryption: Lock,
  cicd: RefreshCw,
  chatgpt: Bot,
  antigravity: Sparkles,
};

interface SkillIconProps {
  icon: BrandIconKey | GenericIconKey;
  className?: string;
}

export default function SkillIcon({ icon, className = 'w-4 h-4' }: SkillIconProps) {
  if (icon in BRAND_ICONS) {
    const brand = BRAND_ICONS[icon as BrandIconKey];
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
        <path d={brand.path} />
      </svg>
    );
  }

  const Generic = GENERIC_ICONS[icon as GenericIconKey];
  return <Generic className={className} strokeWidth={1.75} aria-hidden="true" />;
}
