/** Site footer — copyright, legal link (required by the author's Google Play apps) and social links */

import { Github, Facebook } from 'lucide-react';
import { SITE_CONFIG } from '@/lib/constants';
import { useI18n } from '@/lib/i18n';

export default function Footer() {
  const currentYear = new Date().getFullYear();
  const { t } = useI18n();

  const socials = [
    { name: 'GitHub', href: SITE_CONFIG.socials.github, icon: Github },
    { name: 'Facebook', href: SITE_CONFIG.socials.facebook, icon: Facebook },
  ];

  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-5xl px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <p>
            &copy; {currentYear} {SITE_CONFIG.name}
          </p>
          <span className="hidden sm:inline text-border" aria-hidden="true">
            |
          </span>
          {/* Privacy policy & terms — linked from the Google Play listings of my apps, must stay reachable */}
          <a
            href={SITE_CONFIG.legalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs hover:text-primary transition-colors"
          >
            {t.footer.legal}
          </a>
        </div>
        <div className="flex items-center gap-3">
          {socials.map((social) => (
            <a
              key={social.name}
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-primary transition-colors"
              aria-label={social.name}
            >
              <social.icon className="w-4 h-4" />
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
