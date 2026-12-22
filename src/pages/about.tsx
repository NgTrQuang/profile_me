/** About page — bio & career direction, experience timeline, grouped technical skills, education & certifications */

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Briefcase, GraduationCap, Award, Compass } from 'lucide-react';
import SEOHead from '@/components/SEOHead';
import SkillIcon from '@/components/SkillIcon';
import { SKILL_GROUPS, SITE_CONFIG } from '@/lib/constants';
import { useI18n } from '@/lib/i18n';

/** Stagger animation variants */
const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.05 },
  },
};

const item = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
};

/** Section heading with a small accent bar */
function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <motion.h2
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      className="flex items-center gap-3 text-2xl font-semibold tracking-tight"
    >
      <span className="h-6 w-1 rounded-full bg-primary" aria-hidden="true" />
      {children}
    </motion.h2>
  );
}

export default function AboutPage() {
  const { t } = useI18n();

  return (
    <>
      <SEOHead
        title={t.about.title}
        description={t.about.seoDescription.replace('{name}', SITE_CONFIG.name)}
        path="/about/"
      />

      <div className="mx-auto max-w-5xl px-6 py-16 md:py-24 space-y-20">
        {/* Bio + career direction */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">{t.about.title}</h1>
          <div className="mt-6 max-w-3xl space-y-4 text-muted-foreground leading-relaxed">
            <p>{t.about.bio1}</p>
            <p>{t.about.bio2}</p>
            <p>{t.about.bio3}</p>
          </div>

          <div className="mt-8 max-w-3xl flex gap-4 rounded-xl border border-primary/30 bg-primary/5 px-5 py-4">
            <Compass className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold">{t.about.careerTitle}</h2>
              <p className="mt-1 text-sm text-muted-foreground leading-relaxed">{t.about.career}</p>
            </div>
          </div>
        </motion.section>

        {/* Experience timeline */}
        <section>
          <SectionTitle>{t.about.experienceTitle}</SectionTitle>
          <div className="mt-8">
            {t.experiences.map((exp, index) => (
              <motion.div
                key={exp.company}
                initial={{ opacity: 0, x: -20 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.1 }}
                className="relative pl-8 pb-10 last:pb-0 border-l border-border"
              >
                {/* Timeline dot — the most recent role is highlighted */}
                <div
                  className={`absolute left-0 top-1 -translate-x-1/2 w-3 h-3 rounded-full border-2 bg-background ${
                    index === 0 ? 'border-primary' : 'border-border'
                  }`}
                />

                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1">
                  <div>
                    <h3 className="text-base font-semibold">{exp.title}</h3>
                    <p className="mt-0.5 text-sm text-muted-foreground flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5" />
                      {exp.company}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground font-mono whitespace-nowrap sm:mt-1">
                    {exp.period}
                  </span>
                </div>
                <ul className="mt-3 text-sm text-muted-foreground leading-relaxed list-disc pl-5 space-y-1 marker:text-primary/60">
                  {exp.description.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </motion.div>
            ))}
          </div>
        </section>

        {/* Technical skills — grouped like the CV */}
        <section>
          <SectionTitle>{t.about.skillsTitle}</SectionTitle>
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {SKILL_GROUPS.map((group) => (
              <motion.div
                key={group.key}
                variants={container}
                initial="hidden"
                whileInView="show"
                viewport={{ once: true }}
                className="rounded-xl border border-border bg-card p-5"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t.skillGroups[group.key]}
                </h3>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {group.items.map((skill) => (
                    <motion.li
                      key={skill.name}
                      variants={item}
                      className="group inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center transition-colors group-hover:text-primary">
                        <SkillIcon icon={skill.icon} className="h-3.5 w-3.5" />
                      </span>
                      {skill.name}
                    </motion.li>
                  ))}
                </ul>
              </motion.div>
            ))}
          </div>
        </section>

        {/* Education & certifications side by side */}
        <section className="grid gap-12 md:grid-cols-2">
          <div>
            <SectionTitle>{t.about.educationTitle}</SectionTitle>
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="mt-6 flex items-start gap-4 px-5 py-4 rounded-xl border border-border bg-card"
            >
              <GraduationCap className="w-6 h-6 text-primary shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold">{t.education.university}</h3>
                <p className="text-sm text-muted-foreground">{t.education.major}</p>
                <p className="text-sm text-muted-foreground">{t.education.degree}</p>
                <p className="mt-1 text-xs text-muted-foreground font-mono">{t.education.period}</p>
              </div>
            </motion.div>
          </div>

          <div>
            <SectionTitle>{t.about.certificationsTitle}</SectionTitle>
            <div className="mt-6 space-y-3">
              {t.certifications.map((cert) => (
                <motion.div
                  key={cert.name}
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  className="flex items-start gap-4 px-5 py-4 rounded-xl border border-border bg-card"
                >
                  <Award className="w-6 h-6 text-primary shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-base font-semibold">{cert.name}</h3>
                    <p className="mt-1 text-xs text-muted-foreground font-mono">{cert.date}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
