/** Vietnamese translations — default language */

/** Translatable text of a project (matched to PROJECTS in constants by `id`) */
export interface ProjectText {
  id: string;
  title: string;
  description: string;
  /** Project type / context shown on professional projects, e.g. "Full-Stack · HPK Vietnam" */
  kind?: string;
  /** Key contributions, shown as bullet points on professional projects */
  highlights?: string[];
}

/** A role the author is looking for, with a short reason why it fits */
export interface RoleText {
  title: string;
  note: string;
}

const projectsData: ProjectText[] = [
  {
    id: 'hpk-esmart',
    title: 'Hệ thống giao tiếp IoT thời gian thực (HPK eSMART)',
    kind: 'Full-Stack · HPK Vietnam',
    description:
      'Nền tảng IoT thời gian thực kết nối thiết bị, backend và ứng dụng web/mobile.',
    highlights: [
      'Phụ trách phần lớn việc thiết kế và phát triển nền tảng: backend, web, mobile và firmware.',
      'Triển khai giao tiếp hai chiều: thiết bị gửi số đo qua HTTP, nhận lệnh điều khiển qua MQTT; đã thử nghiệm với khoảng 10 thiết bị.',
      'Xây dựng pipeline dữ liệu với hàng đợi Redis và worker ghi MongoDB theo lô, tách việc nhận số đo khỏi việc ghi database.',
      'Phát triển firmware ESP8266/ESP32: đọc công tơ điện qua Modbus RTU, điều khiển robot lau pin mặt trời và van nước.',
      'Xây dựng luồng đăng ký và đăng nhập với OTP và JWT.',
      'Phát triển API cho giám sát, thống kê và tính hóa đơn điện nước.',
      'Triển khai và vận hành với Nginx, PM2 ở quy mô nhỏ (5-6 thiết bị lắp thực tế); xử lý sự cố dựa trên log và trạng thái tiến trình.',
    ],
  },
  {
    id: 'rtsp-recognition',
    title: 'Hệ thống xử lý video RTSP & nhận diện người',
    kind: 'Desktop Application',
    description:
      'Hệ thống xử lý video thời gian thực từ luồng camera RTSP, phát hiện và nhận diện danh tính.',
    highlights: [
      'Xác định yêu cầu và phát triển ứng dụng desktop với sự hỗ trợ của AI, dùng camera RTSP thông thường thay cho camera nhận diện chuyên dụng; dừng ở mức thử nghiệm, chưa triển khai cho khách.',
      'Chọn chạy bằng CPU để phù hợp máy phổ thông; nâng từ 2 lên 6 camera chạy đồng thời trên laptop i5-9300H nhờ dùng chung model, luồng phụ và loại bỏ khung hình thừa.',
      'Nhận diện bằng model có sẵn: lưu embedding trong PostgreSQL (pgvector) và so khớp trong bộ nhớ.',
      'Lưu nhật ký tại chỗ trước, tự động gửi lại về server khi có mạng.',
    ],
  },
  {
    id: 'ecommerce',
    title: 'Nền tảng thương mại điện tử (2 hệ thống)',
    kind: 'Full-Stack · Freelance',
    description:
      'Nền tảng bán hàng full-stack, tùy biến và bàn giao mã nguồn cho hai khách hàng.',
    highlights: [
      'Xây dựng một nền tảng thương mại điện tử full-stack và tùy biến thành hai hệ thống cho khách.',
      'Xây dựng RESTful API cho các module sản phẩm, đơn hàng và xác thực.',
      'Thiết kế schema MongoDB linh hoạt cho quy trình đơn hàng.',
      'Tích hợp thanh toán PayPal (môi trường thử nghiệm), xác nhận thanh toán ở phía server.',
      'Xây dựng giao diện responsive với React và TailwindCSS.',
    ],
  },
  {
    id: 'iot-loadtest',
    title: 'Thử tải đường nhận số liệu IoT',
    description:
      'Dự án thử nghiệm có AI hỗ trợ: 1000 thiết bị giả lập gửi số liệu qua API, Redis Streams và worker vào MongoDB. Không mất bản ghi nào, kể cả khi worker bị tắt đột ngột; tối đa khoảng 1.800 bản ghi/giây trên một laptop i5-9300H.',
  },
  {
    id: 'book-marketplace',
    title: 'Hệ thống mua bán sách trực tuyến',
    description:
      'Luận văn tốt nghiệp, tự thực hiện: nền tảng mua bán sách với backend Java (Spring) theo kiến trúc phân lớp Controller - Service - Repository: xác thực, danh mục sản phẩm, vòng đời đơn hàng, thanh toán VNPay (môi trường thử nghiệm) và trang quản trị.',
  },
  {
    id: 'chatflow',
    title: 'ChatFlow — Ứng dụng chat thời gian thực',
    description:
      'Nền tảng chat full-stack với phòng công khai/riêng tư và tin nhắn trực tiếp, xác thực JWT, quản lý bạn bè và trạng thái online qua Socket.io, lưu trữ PostgreSQL và cache Redis.',
  },
  {
    id: 'weather-point',
    title: 'The Weather Point',
    description:
      'Ứng dụng tổng hợp dữ liệu thời tiết, chất lượng không khí và vị trí, tập trung vào xử lý dữ liệu bất đồng bộ và cập nhật thời gian thực.',
  },
  {
    id: 'financial-stats',
    title: 'Website thống kê tài sản tài chính',
    description:
      'Ứng dụng web tương tác trình bày dữ liệu và thống kê tài sản tài chính trực quan bằng biểu đồ.',
  },
  {
    id: 'evolution-systems',
    title: 'The Evolution of Modern Systems',
    description:
      'Trang web thông tin trình bày sự tiến hóa của hệ thống phần mềm và kiến trúc ứng dụng hiện đại qua từng giai đoạn.',
  },
  {
    id: 'card-creator',
    title: 'Dynamic Card Creator',
    description:
      'Ứng dụng tạo thiệp cá nhân hóa ngay trên trình duyệt với kiến trúc component tái sử dụng và nhiều mẫu hiển thị.',
  },
];

const primaryRoles: RoleText[] = [
  { title: 'Backend Developer (Node.js)', note: 'RESTful API, MongoDB/PostgreSQL, MQTT, vận hành production' },
  { title: 'Full-Stack Developer', note: 'Node.js, React, Flutter — từ thiết kế dữ liệu đến triển khai' },
];

const openRoles: RoleText[] = [
  { title: 'Lập trình IoT / Tích hợp thiết bị', note: 'Firmware ESP8266/ESP32, Modbus RTU, MQTT và phía server nhận dữ liệu' },
  { title: 'Chuyên viên phân tích dữ liệu (Junior)', note: 'Pipeline thu thập & xử lý dữ liệu, SQL, Python' },
  { title: 'Hỗ trợ kỹ thuật / IT Helpdesk / Application Support', note: 'Hỗ trợ khách hàng về phần mềm, hóa đơn điện tử, máy POS; xử lý sự cố trên Linux, Nginx, PM2' },
  { title: 'Tích hợp hệ thống', note: 'Tích hợp API bên thứ ba, cổng thanh toán, thiết bị kết nối' },
];

const vi = {
  // Navigation
  nav: {
    home: 'Trang chủ',
    about: 'Giới thiệu',
    projects: 'Dự án',
    blog: 'Blog',
    contact: 'Liên hệ',
  },

  // Home page
  home: {
    availableForWork: 'Sẵn sàng nhận việc',
    tagline: 'Lập trình viên phần mềm',
    description:
      'Software Developer với hơn 2 năm kinh nghiệm, tập trung vào backend Node.js và hệ thống IoT: từ firmware ESP8266/ESP32, API nhận dữ liệu đến ứng dụng web và mobile.',
    viewProjects: 'Xem dự án',
    contactMe: 'Liên hệ',
    stats: {
      experience: 'Năm kinh nghiệm',
      cameras: 'Camera đồng thời sau tối ưu',
      projects: 'Dự án thực tế và cá nhân',
    },
    featuredTitle: 'Dự án tiêu biểu',
    featuredSubtitle: 'Các hệ thống tôi đã tham gia xây dựng và vận hành trong công việc thực tế.',
    viewAll: 'Xem tất cả dự án',
  },

  // About page
  about: {
    title: 'Giới thiệu',
    seoDescription: 'Tìm hiểu thêm về {name} — kỹ năng, kinh nghiệm và nền tảng.',
    bio1: 'Software Developer với hơn 2 năm kinh nghiệm, tập trung vào backend Node.js và hệ thống IoT: từ firmware ESP8266/ESP32, API nhận dữ liệu đến ứng dụng web và mobile.',
    bio2: 'Có kinh nghiệm phát triển RESTful API, tích hợp các thành phần ứng dụng, quản lý cơ sở dữ liệu PostgreSQL và MongoDB, cũng như bảo trì các hệ thống ứng dụng thời gian thực. Quen thuộc với môi trường máy chủ Linux, Nginx, PM2 và công việc bảo trì ứng dụng production.',
    bio3: 'Có kỹ năng tích hợp hệ thống, xử lý dữ liệu, xử lý sự cố (troubleshooting) và phát triển phần mềm có hỗ trợ AI, luôn chạy thử và điều chỉnh cho phù hợp với kiến trúc trước khi đưa vào dự án.',
    careerTitle: 'Định hướng nghề nghiệp',
    career:
      'Hướng tới vai trò Solution Architect trong dài hạn: hiểu rõ bài toán nghiệp vụ, lựa chọn công nghệ phù hợp và thiết kế giải pháp kết nối các thành phần — từ thiết bị, backend đến ứng dụng — dựa trên nền tảng kinh nghiệm backend, tích hợp hệ thống và vận hành production đang tích lũy.',
    skillsTitle: 'Kỹ năng kỹ thuật',
    experienceTitle: 'Kinh nghiệm làm việc',
    educationTitle: 'Học vấn',
    certificationsTitle: 'Chứng chỉ',
  },

  // Skill group titles (keys match SKILL_GROUPS in constants)
  skillGroups: {
    backend: 'Backend & Tích hợp',
    iot: 'IoT & Firmware',
    database: 'Cơ sở dữ liệu',
    languages: 'Ngôn ngữ lập trình',
    security: 'API & Bảo mật',
    frontend: 'Frontend & Mobile',
    devops: 'Triển khai & DevOps',
    ai: 'Phát triển có hỗ trợ AI',
  },

  // Projects page
  projects: {
    title: 'Dự án',
    seoDescription: 'Dự án thực tế và cá nhân của {name} — IoT thời gian thực, xử lý video, thương mại điện tử và ứng dụng web.',
    subtitle: 'Các hệ thống tôi đã xây dựng trong công việc thực tế và những dự án cá nhân để học hỏi, thử nghiệm công nghệ.',
    professionalTitle: 'Dự án thực tế',
    personalTitle: 'Dự án cá nhân & học tập',
    demo: 'Demo',
    source: 'Mã nguồn',
    confidential: 'Mã nguồn thuộc doanh nghiệp/khách hàng — không công khai',
  },

  // Blog page
  blog: {
    title: 'Blog',
    seoDescription: 'Bài viết về backend, IoT, xử lý dữ liệu và vận hành hệ thống.',
    subtitle: 'Cách tiếp cận và bài học về backend, IoT, xử lý dữ liệu và vận hành hệ thống.',
    noPosts: 'Chưa có bài viết. Hãy quay lại sau!',
    backToBlog: 'Quay lại Blog',
    minRead: 'phút đọc',
  },

  // Contact page
  contact: {
    title: 'Liên hệ',
    seoDescription: 'Liên hệ với {name} — đang tìm kiếm cơ hội Backend / Full-Stack Developer tại Vĩnh Long, Cần Thơ, TP. Hồ Chí Minh hoặc remote.',
    subtitle:
      'Tôi đang tìm kiếm cơ hội làm việc toàn thời gian. Nếu quý công ty đang tuyển dụng vị trí phù hợp, rất mong nhận được email trao đổi — tôi sẵn sàng phỏng vấn và cung cấp CV chi tiết khi được yêu cầu.',
    rolesTitle: 'Vị trí mong muốn',
    primaryRoles,
    openRolesTitle: 'Sẵn sàng trao đổi thêm',
    openRolesIntro:
      'Ngoài các vị trí chính, tôi cởi mở với những vị trí liên quan khi phù hợp với kinh nghiệm thực tế — đặc biệt là các công việc gắn với tích hợp hệ thống, xử lý dữ liệu và vận hành:',
    openRoles,
    locationsTitle: 'Khu vực làm việc',
    locations: ['Vĩnh Long', 'Cần Thơ', 'TP. Hồ Chí Minh', 'Remote'],
    emailLabel: 'Email',
    socialLabel: 'Mạng xã hội',
    copied: 'Đã sao chép!',
    copy: 'Sao chép',
  },

  // Footer
  footer: {
    legal: 'Chính sách bảo mật · Điều khoản dịch vụ',
  },

  // Command palette
  cmd: {
    placeholder: 'Nhập lệnh hoặc tìm kiếm...',
    noResults: 'Không tìm thấy kết quả.',
    navigation: 'Điều hướng',
    theme: 'Giao diện',
    lightMode: 'Chế độ sáng',
    darkMode: 'Chế độ tối',
    open: 'Mở bảng lệnh',
    search: 'Tìm nhanh',
  },

  // Theme toggle
  themeToggle: {
    switchToLight: 'Chuyển sang chế độ sáng',
    switchToDark: 'Chuyển sang chế độ tối',
  },

  // Language
  lang: {
    switchTo: 'English',
    label: 'VI',
  },

  // Experiences
  experiences: [
    {
      title: 'Full-Stack Engineer (Vai trò đa chức năng)',
      company: 'Công ty Cổ Phần Công nghệ & Đào tạo HPK Việt Nam',
      period: 'Tháng 12/2024 — Tháng 9/2026',
      description: [
        'Phát triển và bảo trì các ứng dụng web và mobile tích hợp với dịch vụ backend và thiết bị IoT thời gian thực.',
        'Thiết kế và xây dựng RESTful API phục vụ giao tiếp giữa ứng dụng frontend, dịch vụ backend và các thiết bị kết nối.',
        'Làm việc với PostgreSQL và MongoDB để quản lý dữ liệu ứng dụng và hỗ trợ các quy trình nghiệp vụ.',
        'Triển khai luồng xử lý dữ liệu với Redis và giao tiếp thiết bị bằng MQTT/EMQX.',
        'Phát triển firmware ESP8266/ESP32 cho thiết bị đọc điện, điều khiển van nước và robot lau pin mặt trời.',
        'Tham gia triển khai ứng dụng, bảo trì hệ thống production và xử lý sự cố trên môi trường Linux với Nginx và PM2.',
        'Bảo trì các phần mềm sẵn có của công ty và hỗ trợ khách hàng, gồm hệ thống quản lý dữ liệu bán hàng và xuất hóa đơn điện tử cho cửa hàng xăng dầu.',
        'Xử lý lỗi hóa đơn điện tử cho khách, phối hợp với các nhà cung cấp dịch vụ hóa đơn để khắc phục.',
        'Lắp đặt và cấu hình thiết bị, mạng tại cửa hàng xăng dầu ở nhiều tỉnh; phụ trách bảo trì phần cứng cho 4-5 cửa hàng, sau đó hỗ trợ từ xa.',
        'Kiểm thử và đề xuất giải pháp cho hệ thống quản lý trường học, kết nối với ứng dụng nhận diện qua HTTP.',
        'Kiểm tra logic nghiệp vụ, luồng dữ liệu, quan hệ cơ sở dữ liệu và phân quyền truy cập nhằm đảm bảo độ tin cậy của ứng dụng.',
      ],
    },
    {
      title: 'Lập trình viên Full-Stack',
      company: 'Freelancer',
      period: 'Tháng 12/2023 — Tháng 12/2024',
      description: [
        'Phát triển trọn vẹn các ứng dụng web, bao gồm các nền tảng thương mại điện tử với đầy đủ backend và frontend.',
        'Xây dựng RESTful API và thiết kế kiến trúc frontend dạng module với React.',
        'Thiết kế mô hình dữ liệu, hoàn thiện sản phẩm và bàn giao mã nguồn cho khách hàng.',
      ],
    },
    {
      title: 'Cộng tác viên',
      company: 'Công ty TNHH Besoft',
      period: 'Tháng 9/2023 — Tháng 12/2023',
      description: [
        'Xử lý và chỉnh sửa tài liệu dự án theo yêu cầu.',
        'Phối hợp với các thành viên trong môi trường làm việc có tổ chức.',
      ],
    },
  ],

  // Education
  education: {
    university: 'Đại học Cần Thơ',
    major: 'Ngành Công nghệ Thông tin',
    degree: 'Bằng Kỹ sư Công nghệ Thông tin',
    period: '2019 — 2024',
  },

  // Certifications
  certifications: [{ name: 'Chứng chỉ tiếng Anh trình độ B1', date: '09/2024' }],

  // Projects data (translatable content, matched by id)
  projectsData,
};

export type Translations = typeof vi;
export default vi;
