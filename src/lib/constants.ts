/** Site-wide constants and personal data (translatable text lives in src/lib/i18n) */

import type { BrandIconKey } from './brand-icons';

export const SITE_CONFIG = {
  name: 'Nguyen Tri Quang',
  title: 'Nguyen Tri Quang — Software Developer',
  description:
    'Software Developer with 2+ years of experience, focused on Node.js backends and IoT systems: from ESP8266/ESP32 firmware and data-ingestion APIs to web and mobile applications.',
  url: 'https://profile-me-delta.vercel.app',
  locale: 'vi_VN',
  author: 'Nguyen Tri Quang',
  email: 'ngtrquangit@gmail.com',
  tagline: 'Software Developer',
  avatar: '/images/ANH_AVATAR.jpg',
  /** External page hosting the privacy policy / terms for the author's Google Play apps — must stay linked */
  legalUrl: 'https://legal-info-center.vercel.app',
  socials: {
    github: 'https://github.com/NgTrQuang',
    facebook: 'https://web.facebook.com/it.ngtrquang',
  },
};

/**
 * Feature flags.
 * `blog` shows the blog in navigation and the command palette.
 * When turning it off, also remove the blog URLs from public/sitemap.xml.
 */
export const FEATURES = {
  blog: true,
};

/* ------------------------------------------------------------------ */
/* Skills                                                              */
/* ------------------------------------------------------------------ */

/** Generic icons for skills that have no brand logo (rendered with lucide-react) */
export type GenericIconKey =
  | 'realtime'
  | 'integration'
  | 'database'
  | 'api'
  | 'otp'
  | 'captcha'
  | 'oauth'
  | 'encryption'
  | 'cicd'
  | 'chatgpt'
  | 'antigravity';

export interface SkillItem {
  name: string;
  icon: BrandIconKey | GenericIconKey;
}

export type SkillGroupKey = 'backend' | 'iot' | 'database' | 'languages' | 'security' | 'frontend' | 'devops' | 'ai';

export interface SkillGroup {
  key: SkillGroupKey;
  items: SkillItem[];
}

/** Technical skills shown on the About page */
export const SKILL_GROUPS: SkillGroup[] = [
  {
    key: 'backend',
    items: [
      { name: 'Node.js', icon: 'nodejs' },
      { name: 'Express.js', icon: 'express' },
      { name: 'Spring Boot', icon: 'springboot' },
      { name: 'Real-time Data Processing', icon: 'realtime' },
      { name: 'Third-party API & Payment Integration', icon: 'integration' },
    ],
  },
  {
    key: 'iot',
    items: [
      { name: 'ESP8266 / ESP32 (Arduino C++)', icon: 'integration' },
      { name: 'MQTT (EMQX)', icon: 'mqtt' },
      { name: 'Modbus RTU / RS485', icon: 'realtime' },
    ],
  },
  {
    key: 'database',
    items: [
      { name: 'MongoDB', icon: 'mongodb' },
      { name: 'MySQL', icon: 'mysql' },
      { name: 'PostgreSQL', icon: 'postgresql' },
      { name: 'Redis', icon: 'redis' },
      { name: 'Database Design & Data Modeling', icon: 'database' },
    ],
  },
  {
    key: 'languages',
    items: [
      { name: 'JavaScript (ES6+)', icon: 'javascript' },
      { name: 'TypeScript (Basic)', icon: 'typescript' },
      { name: 'Java', icon: 'java' },
      { name: 'Python', icon: 'python' },
      { name: 'PHP (Basic)', icon: 'php' },
    ],
  },
  {
    key: 'security',
    items: [
      { name: 'RESTful API Design', icon: 'api' },
      { name: 'JWT Authentication', icon: 'jwt' },
      { name: 'OTP', icon: 'otp' },
      { name: 'reCAPTCHA', icon: 'captcha' },
      { name: 'OAuth 2.0', icon: 'oauth' },
      { name: 'Password Hashing (BCrypt)', icon: 'encryption' },
    ],
  },
  {
    key: 'frontend',
    items: [
      { name: 'React', icon: 'react' },
      { name: 'TailwindCSS', icon: 'tailwind' },
      { name: 'HTML5', icon: 'html5' },
      { name: 'CSS3', icon: 'css' },
      { name: 'Flutter (Mobile)', icon: 'flutter' },
    ],
  },
  {
    key: 'devops',
    items: [
      { name: 'Git', icon: 'git' },
      { name: 'Linux', icon: 'linux' },
      { name: 'Docker (Basic)', icon: 'docker' },
      { name: 'Nginx', icon: 'nginx' },
      { name: 'PM2', icon: 'pm2' },
      { name: 'CI/CD Basics', icon: 'cicd' },
      { name: 'Vercel', icon: 'vercel' },
      { name: 'Render', icon: 'render' },
    ],
  },
  {
    key: 'ai',
    items: [
      { name: 'ChatGPT', icon: 'chatgpt' },
      { name: 'Claude', icon: 'claude' },
      { name: 'Cursor', icon: 'cursor' },
      { name: 'Windsurf', icon: 'windsurf' },
      { name: 'Antigravity', icon: 'antigravity' },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

export interface Project {
  /** Stable id — translated text in i18n `projectsData` is looked up by this id */
  id: string;
  /** `professional` = real work for a company/client (from the CV); `personal` = side & study projects */
  category: 'professional' | 'personal';
  techStack: string[];
  demoUrl: string;
  githubUrl: string;
  /** Time range shown on professional projects */
  period?: string;
}

export const PROJECTS: Project[] = [
  // Professional projects — order = display order on home & projects page
  {
    id: 'hpk-esmart',
    category: 'professional',
    period: 'Dec 2024 — Jun 2025',
    techStack: ['Node.js', 'React (Web)', 'Flutter (Mobile)', 'MongoDB', 'Redis', 'MQTT (EMQX)', 'ESP8266/ESP32', 'Nginx', 'PM2'],
    demoUrl: '',
    githubUrl: '',
  },
  {
    id: 'rtsp-recognition',
    category: 'professional',
    period: 'Jun 2025 — Dec 2025',
    techStack: ['Python', 'OpenCV', 'InsightFace', 'ONNX Runtime', 'PostgreSQL (pgvector)'],
    demoUrl: '',
    githubUrl: '',
  },
  {
    id: 'ecommerce',
    category: 'professional',
    period: 'Aug 2024 — Dec 2024',
    techStack: ['Node.js', 'React', 'MongoDB', 'TailwindCSS', 'PayPal'],
    demoUrl: '',
    githubUrl: '',
  },

  // Personal & study projects
  {
    id: 'iot-loadtest',
    category: 'personal',
    techStack: ['Node.js', 'Express.js', 'Redis Streams', 'MongoDB', 'MQTT (EMQX)', 'Docker'],
    demoUrl: '',
    githubUrl: '',
  },
  {
    id: 'book-marketplace',
    category: 'personal',
    techStack: ['Java', 'Spring Framework', 'MySQL', 'React', 'Axios', 'MUI', 'Bootstrap'],
    demoUrl: '',
    githubUrl: '',
  },
  {
    id: 'chatflow',
    category: 'personal',
    techStack: ['React 18', 'Vite', 'Zustand', 'Socket.io', 'Node.js', 'Express.js', 'PostgreSQL (Neon)', 'Redis (Upstash)', 'JWT'],
    demoUrl: 'https://chatflow-seven.vercel.app',
    githubUrl: '',
  },
  {
    id: 'weather-point',
    category: 'personal',
    techStack: ['Next.js', 'TypeScript', 'TailwindCSS', 'WebSocket', 'D3.js'],
    demoUrl: 'https://the-weather-point.vercel.app',
    githubUrl: 'https://github.com/NgTrQuang/the-weather-point',
  },
  {
    id: 'financial-stats',
    category: 'personal',
    techStack: ['Next.js', 'React', 'TypeScript', 'TailwindCSS', 'Chart.js/Recharts'],
    demoUrl: 'https://financial-asset-statistics-website.vercel.app',
    githubUrl: 'https://github.com/NgTrQuang/financial-asset-statistics-website',
  },
  {
    id: 'evolution-systems',
    category: 'personal',
    techStack: ['Next.js', 'React', 'TypeScript', 'TailwindCSS', 'Framer Motion'],
    demoUrl: 'https://the-evolution-of-modern-systems.vercel.app',
    githubUrl: '',
  },
  {
    id: 'card-creator',
    category: 'personal',
    techStack: ['React', 'JavaScript', 'TailwindCSS', 'Vite'],
    demoUrl: 'https://dynamic-card-creator.onrender.com',
    githubUrl: 'https://github.com/NgTrQuang/dynamic-card-creator',
  },
];
