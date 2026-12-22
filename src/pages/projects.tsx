/** Projects page — professional (CV) projects first, then personal & study projects */

import { motion } from 'framer-motion';
import SEOHead from '@/components/SEOHead';
import { ProfessionalProjectCard, PersonalProjectCard } from '@/components/ProjectCards';
import { PROJECTS, SITE_CONFIG } from '@/lib/constants';
import { useI18n } from '@/lib/i18n';

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.08 },
  },
};

const professional = PROJECTS.filter((p) => p.category === 'professional');
const personal = PROJECTS.filter((p) => p.category === 'personal');

export default function ProjectsPage() {
  const { t } = useI18n();

  return (
    <>
      <SEOHead
        title={t.projects.title}
        description={t.projects.seoDescription.replace('{name}', SITE_CONFIG.name)}
        path="/projects/"
      />

      <div className="mx-auto max-w-5xl px-6 py-16 md:py-24">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">{t.projects.title}</h1>
          <p className="mt-3 text-muted-foreground max-w-2xl">{t.projects.subtitle}</p>
        </motion.div>

        {/* Professional projects */}
        <section className="mt-14">
          <h2 className="flex items-center gap-3 text-xl font-semibold tracking-tight">
            <span className="h-5 w-1 rounded-full bg-primary" aria-hidden="true" />
            {t.projects.professionalTitle}
          </h2>
          <motion.div
            variants={container}
            initial="hidden"
            animate="show"
            className="mt-6 grid gap-6"
          >
            {professional.map((project) => (
              <ProfessionalProjectCard key={project.id} project={project} />
            ))}
          </motion.div>
        </section>

        {/* Personal & study projects */}
        <section className="mt-16">
          <h2 className="flex items-center gap-3 text-xl font-semibold tracking-tight">
            <span className="h-5 w-1 rounded-full bg-border" aria-hidden="true" />
            {t.projects.personalTitle}
          </h2>
          <motion.div
            variants={container}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true }}
            className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {personal.map((project) => (
              <PersonalProjectCard key={project.id} project={project} />
            ))}
          </motion.div>
        </section>
      </div>
    </>
  );
}
