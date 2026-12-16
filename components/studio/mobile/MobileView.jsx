'use client';
// Phone layout root (below 768px). StudioView renders this over the desktop frame for the sections that have a phone
// screen. The frame stays mounted but hidden (.m-desk in mobile.css), so the board's own dialogs (project details,
// idea details, capture, research, brand editor) open over these screens unchanged.
import Projects from './Projects';
import Menu from './Menu';
import Daily from './Daily';
import Inbox from './Inbox';
import Ideas from './Ideas';
import Brand from './Brand';
import Content from './Content';
import Performance from './Performance';
import Users from './Users';
import Roles from './Roles';
import Workload from './Workload';
import Clients from './Clients';
import Finance from './Finance';
import Automations from './Automations';
import ActivityLog from './ActivityLog';
import WhatsNew from './WhatsNew';
import Workspace from './Workspace';
import Account from './Account';

const SCREENS = { menu: Menu, projects: Projects, daily: Daily, alerts: Inbox, ideas: Ideas, brand: Brand, content: Content, perf: Performance,
  team: Users, roles: Roles, pm: Workload, clients: Clients, finance: Finance,
  auto: Automations, logs: ActivityLog, updates: WhatsNew, workspace: Workspace, settings: Account };

// Every section has a phone screen. The board only counts once it is ready to show (V.showBoard).
export function hasPhoneScreen(V) {
  if (!V.phone) return false;
  const nav = V.m.s.nav;
  return nav === 'projects' ? !!V.showBoard : !!SCREENS[nav];
}

export default function MobileView({ V }) {
  const Screen = SCREENS[V.m.s.nav] || Projects;
  return <Screen V={V} />;
}
