/** Contact page — recruiter-oriented: target roles, related roles, work locations, email (with copy) and socials */

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Mail, Github, Facebook, Copy, Check, MapPin, Target, Handshake } from 'lucide-react';
import SEOHead from '@/components/SEOHead';
import { SITE_CONFIG } from '@/lib/constants';
import { useI18n } from '@/lib/i18n';

const fadeUp = (delay: number) => ({
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { delay, duration: 0.5 },
});

export default function ContactPage() {
  const [copied, setCopied] = useState(false);
  const { t } = useI18n();

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SITE_CONFIG.email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* Clipboard API not available */
    }
  };

  const socials = [
    { name: 'GitHub', href: SITE_CONFIG.socials.github, icon: Github },
    { name: 'Facebook', href: SITE_CONFIG.socials.facebook, icon: Facebook },
  ];

  return (
    <>
      <SEOHead
        title={t.contact.title}
        description={t.contact.seoDescription.replace('{name}', SITE_CONFIG.name)}
        path="/contact/"
      />

      <div className="mx-auto max-w-5xl px-6 py-16 md:py-24">
        <motion.div {...fadeUp(0)} className="max-w-2xl">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">{t.contact.title}</h1>
          <p className="mt-4 text-muted-foreground leading-relaxed">{t.contact.subtitle}</p>
        </motion.div>

        <div className="mt-12 grid gap-10 lg:grid-cols-5">
          {/* Left: what I'm looking for */}
          <div className="lg:col-span-3 space-y-10">
            {/* Target roles */}
            <motion.section {...fadeUp(0.1)}>
              <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground uppercase tracking-wider">
                <Target className="w-4 h-4 text-primary" />
                {t.contact.rolesTitle}
              </h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {t.contact.primaryRoles.map((role) => (
                  <li key={role.title} className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
                    <p className="text-sm font-semibold">{role.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{role.note}</p>
                  </li>
                ))}
              </ul>
            </motion.section>

            {/* Related roles */}
            <motion.section {...fadeUp(0.2)}>
              <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground uppercase tracking-wider">
                <Handshake className="w-4 h-4 text-primary" />
                {t.contact.openRolesTitle}
              </h2>
              <p className="mt-3 text-sm text-muted-foreground leading-relaxed">{t.contact.openRolesIntro}</p>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {t.contact.openRoles.map((role) => (
                  <li key={role.title} className="rounded-xl border border-border bg-card px-4 py-3">
                    <p className="text-sm font-medium">{role.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{role.note}</p>
                  </li>
                ))}
              </ul>
            </motion.section>

            {/* Work locations */}
            <motion.section {...fadeUp(0.3)}>
              <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground uppercase tracking-wider">
                <MapPin className="w-4 h-4 text-primary" />
                {t.contact.locationsTitle}
              </h2>
              <ul className="mt-4 flex flex-wrap gap-2">
                {t.contact.locations.map((loc) => (
                  <li
                    key={loc}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-full border border-border bg-card text-muted-foreground"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {loc}
                  </li>
                ))}
              </ul>
            </motion.section>
          </div>

          {/* Right: how to reach me */}
          <motion.aside {...fadeUp(0.2)} className="lg:col-span-2 space-y-10">
            <section className="rounded-xl border border-border bg-card p-5">
              <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
                {t.contact.emailLabel}
              </h2>
              <a
                href={`mailto:${SITE_CONFIG.email}`}
                className="mt-3 flex items-center gap-2 text-base font-medium break-all hover:text-primary transition-colors"
              >
                <Mail className="w-5 h-5 shrink-0" />
                {SITE_CONFIG.email}
              </a>
              <button
                onClick={copyEmail}
                className="mt-4 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border hover:bg-accent transition-colors"
                aria-label="Copy email address"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-green-500" />
                    {t.contact.copied}
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {t.contact.copy}
                  </>
                )}
              </button>
            </section>

            <section>
              <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
                {t.contact.socialLabel}
              </h2>
              <div className="mt-3 flex flex-col gap-2">
                {socials.map((social) => (
                  <a
                    key={social.name}
                    href={social.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-3 px-4 py-3 rounded-xl border border-border hover:bg-accent hover:border-primary/40 transition-all"
                  >
                    <social.icon className="w-5 h-5" />
                    <span className="text-sm font-medium">{social.name}</span>
                  </a>
                ))}
              </div>
            </section>
          </motion.aside>
        </div>
      </div>
    </>
  );
}
