/** English translations */

import type { Translations, ProjectText, RoleText } from './vi';

const projectsData: ProjectText[] = [
  {
    id: 'hpk-esmart',
    title: 'Real-Time IoT Communication System (HPK eSMART)',
    kind: 'Full-Stack · HPK Vietnam',
    description: 'Real-time IoT platform connecting devices, backend services, and web/mobile applications.',
    highlights: [
      'Led most of the design and development of the platform: backend, web, mobile, and firmware.',
      'Implemented two-way device communication: readings sent over HTTP, control commands received over MQTT; tested with about 10 devices.',
      'Built a data pipeline with a Redis queue and workers writing to MongoDB in batches, separating data intake from database writes.',
      'Developed ESP8266/ESP32 firmware: reading power meters over Modbus RTU, and controlling solar-panel cleaning robots and water valves.',
      'Built registration and login flows with OTP and JWT.',
      'Developed APIs for monitoring, statistics, and electricity and water billing.',
      'Deployed and operated the system with Nginx and PM2 at small scale (5-6 devices installed on site), troubleshooting from logs and process status.',
    ],
  },
  {
    id: 'rtsp-recognition',
    title: 'RTSP Video Processing & Human Recognition System',
    kind: 'Desktop Application',
    description: 'Real-time video processing system for RTSP camera streams with detection and identity recognition.',
    highlights: [
      'Defined the requirements and developed a desktop application with AI assistance, using ordinary RTSP cameras in place of dedicated recognition cameras; stayed at the trial stage, not rolled out to customers.',
      'Chose CPU inference to suit everyday PCs; went from 2 to 6 simultaneous cameras on an i5-9300H laptop by sharing one model, using sub-streams and dropping excess frames.',
      'Recognition with a pretrained model: embeddings stored in PostgreSQL (pgvector) and matched in memory.',
      'Saved logs locally first and automatically resent them to the server once the network was back.',
    ],
  },
  {
    id: 'ecommerce',
    title: 'E-Commerce Platforms (2 Systems)',
    kind: 'Full-Stack · Freelance',
    description: 'Full-stack online store platform, customised and delivered as source code to two clients.',
    highlights: [
      'Built a full-stack e-commerce platform and customised it into two systems for clients.',
      'Built RESTful APIs for product, order, and authentication modules.',
      'Designed flexible MongoDB schemas for order workflows.',
      'Integrated PayPal checkout (sandbox) with server-side payment confirmation.',
      'Delivered a responsive UI using React and TailwindCSS.',
    ],
  },
  {
    id: 'iot-loadtest',
    title: 'IoT Data Ingestion Load Test',
    description:
      'AI-assisted experiment: 1000 simulated devices sending readings through an API, Redis Streams, and a worker into MongoDB. No readings lost, even when the worker was killed; about 1,800 readings/s at most on a single i5-9300H laptop.',
  },
  {
    id: 'book-marketplace',
    title: 'Online Book Marketplace System',
    description:
      'Graduation thesis, built solo: a book e-commerce platform with a Java (Spring) backend in a layered Controller - Service - Repository architecture: authentication, product catalog, order lifecycle, VNPay payments (sandbox), and an admin dashboard.',
  },
  {
    id: 'chatflow',
    title: 'ChatFlow — Real-Time Chat Application',
    description:
      'Full-stack chat platform with public/private rooms and direct messages, JWT authentication, friend management, and online presence via Socket.io, backed by PostgreSQL and Redis caching.',
  },
  {
    id: 'weather-point',
    title: 'The Weather Point',
    description:
      'Weather app aggregating weather, air quality, and location data, focused on asynchronous data handling and real-time updates.',
  },
  {
    id: 'financial-stats',
    title: 'Financial Asset Statistics Website',
    description: 'Interactive web app presenting financial asset data and statistics visually through charts.',
  },
  {
    id: 'evolution-systems',
    title: 'The Evolution of Modern Systems',
    description:
      'Informational website showing how software systems and modern application architectures evolved over time.',
  },
  {
    id: 'card-creator',
    title: 'Dynamic Card Creator',
    description:
      'Browser-based app for creating personalized cards, built on reusable components and multiple templates.',
  },
];

const primaryRoles: RoleText[] = [
  { title: 'Backend Developer (Node.js)', note: 'RESTful APIs, MongoDB/PostgreSQL, MQTT, production operations' },
  { title: 'Full-Stack Developer', note: 'Node.js, React, Flutter — from data modeling to deployment' },
];

const openRoles: RoleText[] = [
  { title: 'IoT / Device Integration Developer', note: 'ESP8266/ESP32 firmware, Modbus RTU, MQTT, and the server side that receives the data' },
  { title: 'Junior Data Analyst', note: 'Data collection & processing pipelines, SQL, Python' },
  { title: 'Technical Support / IT Helpdesk / Application Support', note: 'Customer support for software, e-invoicing, and POS devices; troubleshooting on Linux, Nginx, PM2' },
  { title: 'System Integration', note: 'Third-party APIs, payment gateways, connected devices' },
];

const en: Translations = {
  // Navigation
  nav: {
    home: 'Home',
    about: 'About',
    projects: 'Projects',
    blog: 'Blog',
    contact: 'Contact',
  },

  // Home page
  home: {
    availableForWork: 'Available for work',
    tagline: 'Software Developer',
    description:
      'Software Developer with 2+ years of experience, focused on Node.js backends and IoT systems: from ESP8266/ESP32 firmware and data-ingestion APIs to web and mobile applications.',
    viewProjects: 'View Projects',
    contactMe: 'Contact Me',
    stats: {
      experience: 'Years of experience',
      cameras: 'Concurrent cameras after tuning',
      projects: 'Professional & personal projects',
    },
    featuredTitle: 'Featured Work',
    featuredSubtitle: "Systems I've helped build and operate in real-world work.",
    viewAll: 'View all projects',
  },

  // About page
  about: {
    title: 'About Me',
    seoDescription: 'Learn more about {name} — skills, experience, and background.',
    bio1: 'Software Developer with 2+ years of experience, focused on Node.js backends and IoT systems: from ESP8266/ESP32 firmware and data-ingestion APIs to web and mobile applications.',
    bio2: 'Experienced in developing RESTful APIs, integrating application components, managing PostgreSQL and MongoDB databases, and maintaining real-time application systems. Familiar with Linux server environments, Nginx, PM2, and production application maintenance.',
    bio3: 'Skilled in system integration, data processing, troubleshooting, and AI-assisted development, always testing and adapting code to fit the architecture before using it in a project.',
    careerTitle: 'Career Direction',
    career:
      'Working toward a Solution Architect role in the long term: understanding business problems, choosing the right technologies, and designing solutions that connect every component — from devices and backend to applications — built on growing experience in backend development, system integration, and production operations.',
    skillsTitle: 'Technical Skills',
    experienceTitle: 'Work Experience',
    educationTitle: 'Education',
    certificationsTitle: 'Certifications',
  },

  // Skill group titles (keys match SKILL_GROUPS in constants)
  skillGroups: {
    backend: 'Backend & Integration',
    iot: 'IoT & Firmware',
    database: 'Database',
    languages: 'Programming Languages',
    security: 'API & Security',
    frontend: 'Frontend & Mobile',
    devops: 'Deployment & DevOps',
    ai: 'AI-assisted Development',
  },

  // Projects page
  projects: {
    title: 'Projects',
    seoDescription: 'Professional and personal projects by {name} — real-time IoT, video processing, e-commerce, and web applications.',
    subtitle: "Systems I've built in real-world work, plus personal projects for learning and experimenting with technology.",
    professionalTitle: 'Professional Projects',
    personalTitle: 'Personal & Study Projects',
    demo: 'Demo',
    source: 'Source',
    confidential: 'Source code owned by company/client — not public',
  },

  // Blog page
  blog: {
    title: 'Blog',
    seoDescription: 'Articles on backend, IoT, data processing, and running systems.',
    subtitle: 'Approaches and lessons on backend, IoT, data processing, and running systems.',
    noPosts: 'No posts yet. Check back soon!',
    backToBlog: 'Back to Blog',
    minRead: 'min read',
  },

  // Contact page
  contact: {
    title: 'Get in Touch',
    seoDescription:
      'Contact {name} — open to Backend / Full-Stack Developer opportunities in Vinh Long, Can Tho, Ho Chi Minh City, or remote.',
    subtitle:
      "I'm looking for a full-time opportunity. If your company is hiring for a suitable role, I'd be glad to hear from you by email — I'm available for interviews and can share a detailed CV on request.",
    rolesTitle: 'Target Roles',
    primaryRoles,
    openRolesTitle: 'Also Open To',
    openRolesIntro:
      "Beyond my main roles, I'm open to related positions that match my hands-on experience — especially work involving system integration, data processing, and operations:",
    openRoles,
    locationsTitle: 'Work Locations',
    locations: ['Vinh Long', 'Can Tho', 'Ho Chi Minh City', 'Remote'],
    emailLabel: 'Email',
    socialLabel: 'Social',
    copied: 'Copied!',
    copy: 'Copy',
  },

  // Footer
  footer: {
    legal: 'Privacy Policy · Terms of Service',
  },

  // Command palette
  cmd: {
    placeholder: 'Type a command or search...',
    noResults: 'No results found.',
    navigation: 'Navigation',
    theme: 'Theme',
    lightMode: 'Light Mode',
    darkMode: 'Dark Mode',
    open: 'Open command palette',
    search: 'Quick search',
  },

  // Theme toggle
  themeToggle: {
    switchToLight: 'Switch to light mode',
    switchToDark: 'Switch to dark mode',
  },

  // Language
  lang: {
    switchTo: 'Tiếng Việt',
    label: 'EN',
  },

  // Experiences
  experiences: [
    {
      title: 'Full-Stack Engineer (Cross-functional role)',
      company: 'HPK Vietnam Tech & Training JSC',
      period: 'Dec 2024 — Sep 2026',
      description: [
        'Developed and maintained web and mobile applications integrated with backend services and real-time IoT devices.',
        'Designed and implemented RESTful APIs for communication between frontend applications, backend services, and connected devices.',
        'Worked with PostgreSQL and MongoDB to manage application data and support business workflows.',
        'Implemented data processing with Redis and device communication using MQTT/EMQX.',
        'Developed ESP8266/ESP32 firmware for power-meter readers, water-valve controllers, and solar-panel cleaning robots.',
        'Participated in application deployment, production maintenance, and troubleshooting in Linux environments using Nginx and PM2.',
        'Maintained existing company software and supported its customers, including a sales-data and e-invoicing system for fuel stations.',
        'Resolved customer e-invoice errors together with e-invoice service providers.',
        'Installed and configured devices and networks at fuel stations across several provinces; maintained the hardware at 4-5 stations and later provided remote support.',
        'Tested and proposed solutions for a school management system connected to the recognition app over HTTP.',
        'Validated business logic, data flow, database relationships, and access control to ensure application reliability.',
      ],
    },
    {
      title: 'Full-Stack Developer',
      company: 'Freelancer',
      period: 'Dec 2023 — Dec 2024',
      description: [
        'Developed end-to-end web applications, including e-commerce platforms with full backend and frontend implementation.',
        'Built RESTful APIs and designed modular frontend architectures using React.',
        'Designed data models, completed the products, and handed over the source code to clients.',
      ],
    },
    {
      title: 'Collaborator',
      company: 'Besoft Co., Ltd',
      period: 'Sep 2023 — Dec 2023',
      description: [
        'Processed and edited project documents according to requirements.',
        'Collaborated with team members in a structured working environment.',
      ],
    },
  ],

  // Education
  education: {
    university: 'Can Tho University',
    major: 'Major: Information Technology',
    degree: 'Engineering Degree in Information Technology',
    period: '2019 — 2024',
  },

  // Certifications
  certifications: [{ name: 'B1-level English Certificate', date: '09/2024' }],

  // Projects data (matched by id)
  projectsData,
};

export default en;
