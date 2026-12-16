// Section id to URL path. Shared by the board (components/studio/Studio.jsx) and the phone shell, which renders
// real links (components/studio/mobile). 'menu' is the phone's More tab; on desktop it falls back to Projects.
export const NAV_PATH = {
  daily: '/daily', projects: '/projects', ideas: '/ideas', brand: '/brand', alerts: '/inbox', content: '/content', perf: '/performance', settings: '/settings',
  team: '/admin/users', roles: '/admin/roles', pm: '/admin/workload', clients: '/admin/clients', finance: '/admin/finance',
  auto: '/admin/automations', logs: '/admin/logs', updates: '/admin/updates', workspace: '/admin/workspace', menu: '/menu',
};
