/** Home page — hero, key numbers, and featured professional projects */

import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowRight, FolderOpen, Mail } from 'lucide-react';
import SEOHead from '@/components/SEOHead';
import { ProfessionalProjectCard } from '@/components/ProjectCards';
import { PROJECTS, SITE_CONFIG } from '@/lib/constants';
import { getPersonJsonLd } from '@/lib/seo';
import { useI18n } from '@/lib/i18n';

const featuredProjects = PROJECTS.filter((p) => p.category === 'professional');

export default function HomePage() {
  const { t } = useI18n();

  /** Key numbers — experience: Dec 2023 → Sep 2026; cameras: measured on an i5-9300H laptop with sub-streams */
  const stats = [
    { value: '2+', label: t.home.stats.experience },
    { value: '2 → 6', label: t.home.stats.cameras },
    { value: String(PROJECTS.length), label: t.home.stats.projects },
  ];

  return (
    <>
      <SEOHead path="/" jsonLd={getPersonJsonLd()} description={t.home.description} />

      {/* Hero */}
      <section className="relative mx-auto max-w-5xl px-6 pt-24 pb-16 md:pt-32 md:pb-20">
        <div className="flex flex-col items-center text-center">
          {/* Avatar */}
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5 }}
            className="mb-8"
          >
            <div className="relative w-28 h-28 rounded-full overflow-hidden border-2 border-primary/40 bg-muted">
              <img
                src={SITE_CONFIG.avatar}
                alt={SITE_CONFIG.name}
                width={112}
                height={112}
                className="w-full h-full object-cover"
              />
            </div>
          </motion.div>

          {/* Status badge */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.4 }}
            className="mb-6"
          >
            <span className="inline-flex items-center gap-2 px-3 py-1 text-xs font-medium rounded-full border border-border bg-card text-muted-foreground">
              <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
              {t.home.availableForWork}
            </span>
          </motion.div>

          {/* Name */}
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="text-4xl md:text-6xl font-bold tracking-tight"
          >
            {SITE_CONFIG.name}
          </motion.h1>

          {/* Tagline */}
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3, duration: 0.5 }}
            className="mt-4 max-w-lg text-lg font-medium text-primary"
          >
            {t.home.tagline}
          </motion.p>

          {/* Description */}
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4, duration: 0.5 }}
            className="mt-3 max-w-xl text-sm md:text-base text-muted-foreground leading-relaxed"
          >
            {t.home.description}
          </motion.p>

          {/* CTA Buttons */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.5 }}
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
          >
            <Link
              href="/projects/"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-foreground text-background hover:opacity-90 transition-opacity"
            >
              <FolderOpen className="w-4 h-4" />
              {t.home.viewProjects}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              href="/contact/"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-border hover:bg-accent transition-colors"
            >
              <Mail className="w-4 h-4" />
              {t.home.contactMe}
            </Link>
          </motion.div>

          {/* Key numbers */}
          <motion.dl
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.5 }}
            className="mt-14 grid w-full max-w-2xl grid-cols-3 divide-x divide-border rounded-xl border border-border bg-card"
          >
            {stats.map((stat) => (
              <div key={stat.label} className="flex flex-col items-center gap-1 px-3 py-5">
                <dt className="sr-only">{stat.label}</dt>
                <dd className="text-2xl md:text-3xl font-bold tracking-tight text-primary">{stat.value}</dd>
                <dd className="text-xs text-muted-foreground">{stat.label}</dd>
              </div>
            ))}
          </motion.dl>
        </div>

        {/* Decorative gradient (section is `relative`, so this stays behind the hero) */}
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[600px] h-[600px] rounded-full bg-gradient-to-r from-primary/10 to-purple-500/5 blur-3xl" />
        </div>
      </section>

      {/* Featured professional projects */}
      <section className="mx-auto max-w-5xl px-6 pb-24">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
              <span className="h-6 w-1 rounded-full bg-primary" aria-hidden="true" />
              {t.home.featuredTitle}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{t.home.featuredSubtitle}</p>
          </div>
          <Link
            href="/projects/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-primary transition-colors"
          >
            {t.home.viewAll}
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <motion.div
          variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { staggerChildren: 0.08 } } }}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true }}
          className="mt-8 grid gap-6 md:grid-cols-3"
        >
          {featuredProjects.map((project) => (
            <ProfessionalProjectCard key={project.id} project={project} compact />
          ))}
        </motion.div>
      </section>
    </>
  );
}
