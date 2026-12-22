/** Project cards — a detailed card for professional (CV) projects and a compact card for personal projects.
 *  Translated text is looked up by project id, so the order of PROJECTS and projectsData never has to match. */

import { motion } from 'framer-motion';
import { ExternalLink, Github, Lock, Calendar } from 'lucide-react';
import type { Project } from '@/lib/constants';
import { useI18n } from '@/lib/i18n';

const cardVariants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

/** Find the translated text for a project */
function useProjectText(project: Project) {
  const { t } = useI18n();
  return t.projectsData.find((p) => p.id === project.id);
}

function TechTags({ techStack }: { techStack: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {techStack.map((tech) => (
        <li key={tech} className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-muted text-muted-foreground">
          {tech}
        </li>
      ))}
    </ul>
  );
}

/** Demo / Source links — each is shown only when the URL exists */
function ProjectLinks({ project }: { project: Project }) {
  const { t } = useI18n();
  if (!project.demoUrl && !project.githubUrl) return null;

  const linkClass =
    'inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors';
  return (
    <div className="mt-4 flex items-center gap-4 pt-4 border-t border-border">
      {project.demoUrl && (
        <a href={project.demoUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <ExternalLink className="w-3.5 h-3.5" />
          {t.projects.demo}
        </a>
      )}
      {project.githubUrl && (
        <a href={project.githubUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <Github className="w-3.5 h-3.5" />
          {t.projects.source}
        </a>
      )}
    </div>
  );
}

interface ProfessionalCardProps {
  project: Project;
  /** Compact mode (home page) hides the bullet list */
  compact?: boolean;
}

/** Detailed card for real-world projects: type, period, summary, key contributions, stack */
export function ProfessionalProjectCard({ project, compact = false }: ProfessionalCardProps) {
  const { t } = useI18n();
  const text = useProjectText(project);
  if (!text) return null;

  return (
    <motion.article
      variants={cardVariants}
      className="flex flex-col h-full rounded-xl border border-border bg-card p-6 transition-all duration-300 hover:border-primary/40 hover:shadow-lg hover:shadow-black/5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {text.kind && <span className="font-medium text-primary">{text.kind}</span>}
        {project.period && (
          <span className="inline-flex items-center gap-1 font-mono">
            <Calendar className="w-3 h-3" />
            {project.period}
          </span>
        )}
      </div>

      <h3 className="mt-2 text-lg font-semibold leading-snug">{text.title}</h3>
      <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{text.description}</p>

      {!compact && text.highlights && (
        <ul className="mt-4 grid gap-x-8 gap-y-1.5 md:grid-cols-2 text-sm text-muted-foreground leading-relaxed list-disc pl-5 marker:text-primary/60">
          {text.highlights.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      <div className="mt-auto pt-5">
        <TechTags techStack={project.techStack} />
        {project.demoUrl || project.githubUrl ? (
          <ProjectLinks project={project} />
        ) : (
          <p className="mt-4 pt-4 border-t border-border inline-flex w-full items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            {t.projects.confidential}
          </p>
        )}
      </div>
    </motion.article>
  );
}

/** Compact card for personal & study projects */
export function PersonalProjectCard({ project }: { project: Project }) {
  const text = useProjectText(project);
  if (!text) return null;

  return (
    <motion.article
      variants={cardVariants}
      className="flex flex-col h-full rounded-xl border border-border bg-card p-5 transition-all duration-300 hover:border-primary/40 hover:shadow-lg hover:shadow-black/5"
    >
      <h3 className="text-base font-semibold leading-snug">{text.title}</h3>
      <p className="mt-2 flex-1 text-sm text-muted-foreground leading-relaxed">{text.description}</p>
      <div className="mt-4">
        <TechTags techStack={project.techStack} />
      </div>
      <ProjectLinks project={project} />
    </motion.article>
  );
}
