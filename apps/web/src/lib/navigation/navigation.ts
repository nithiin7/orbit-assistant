import {
  AlarmClock,
  Bookmark,
  BookOpen,
  Bot,
  CalendarDays,
  Car,
  CheckSquare,
  Clapperboard,
  FileLock2,
  FolderKanban,
  HeartPulse,
  LayoutDashboard,
  type LucideIcon,
  MapPinned,
  NotebookPen,
  Plane,
  Repeat2,
  Settings,
  ShoppingCart,
  Trophy,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";

export type NavGroupId = "home" | "today" | "life" | "collections" | "automate" | "system";

export type NavGroup = {
  id: NavGroupId;
  /** Shown above the group's links; `null` for groups that need no heading. */
  label: string | null;
};

/**
 * Sidebar sections, in order of how often they're used: home, what today holds, the areas of
 * life you look after, what you keep, then automation.
 */
export const navGroups: readonly NavGroup[] = [
  { id: "home", label: null },
  { id: "today", label: "Today" },
  { id: "life", label: "Life" },
  { id: "collections", label: "Collections" },
  { id: "automate", label: "Automate" },
];

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  description: string;
  /** The sidebar section it sits in; `system` items open from the profile menu instead. */
  group: NavGroupId;
};

/** Primary navigation, in sidebar order. The single source of truth for sidebar links and section routes. */
export const navItems: readonly NavItem[] = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
    description: "An overview of your day across Orbit.",
    group: "home",
  },
  {
    title: "Assistant",
    href: "/assistant",
    icon: Bot,
    description: "Ask Orbit for help, privately.",
    group: "home",
  },
  {
    title: "Tasks",
    href: "/tasks",
    icon: CheckSquare,
    description: "Plan and track what needs doing.",
    group: "today",
  },
  {
    title: "Calendar",
    href: "/calendar",
    icon: CalendarDays,
    description: "Plan events, meetings, and time for your tasks.",
    group: "today",
  },
  {
    title: "Reminders",
    href: "/reminders",
    icon: AlarmClock,
    description: "Get notified about tasks and anything else, once or on a schedule.",
    group: "today",
  },
  {
    title: "Habits",
    href: "/habits",
    icon: Repeat2,
    description: "Build habits and routines, and see how they add up.",
    group: "today",
  },
  {
    title: "Health",
    href: "/health",
    icon: HeartPulse,
    description: "Workouts, measurements, nutrition, activity, and fitness goals.",
    group: "life",
  },
  {
    title: "Finance",
    href: "/finance",
    icon: Wallet,
    description: "Track accounts, income, spending, and transfers.",
    group: "life",
  },
  {
    title: "People",
    href: "/people",
    icon: Users,
    description: "The people who matter, with their birthdays, anniversaries, and reminders.",
    group: "life",
  },
  {
    title: "Notes",
    href: "/notes",
    icon: NotebookPen,
    description: "Capture, organize, and connect your notes and journal.",
    group: "collections",
  },
  {
    title: "Documents",
    href: "/documents",
    icon: FileLock2,
    description: "Store, organize, and find your important documents, and track when they expire.",
    group: "collections",
  },
  {
    title: "Projects",
    href: "/projects",
    icon: FolderKanban,
    description: "What you’re building: repositories, quick links, milestones, and progress.",
    group: "collections",
  },
  {
    title: "Shopping",
    href: "/shopping",
    icon: ShoppingCart,
    description: "Track what to buy across your shopping lists.",
    group: "collections",
  },
  {
    title: "Watchlist",
    href: "/watchlist",
    icon: Clapperboard,
    description: "Movies and series to watch, the ones you're watching, and what you thought.",
    group: "collections",
  },
  {
    title: "Books",
    href: "/books",
    icon: BookOpen,
    description: "Books to read, what you’re reading now, and the lines worth keeping.",
    group: "collections",
  },
  {
    title: "Saved",
    href: "/saved",
    icon: Bookmark,
    description: "Links you come back to, and reels, videos, and articles to get to later.",
    group: "collections",
  },
  {
    title: "Places",
    href: "/places",
    icon: MapPinned,
    description: "Where you’ve been and where you want to go, on a map of your world.",
    group: "collections",
  },
  {
    title: "Trips",
    href: "/trips",
    icon: Plane,
    description: "Plan where you’re going: destinations and a day-by-day itinerary.",
    group: "collections",
  },
  {
    title: "Garage",
    href: "/garage",
    icon: Car,
    description: "Your vehicles, their papers and renewals, services, and fuel.",
    group: "collections",
  },
  {
    title: "Automation",
    href: "/automation",
    icon: Workflow,
    description: "Your personal agent, workflows, and approvals.",
    group: "automate",
  },
  {
    title: "Profile",
    href: "/profile",
    icon: Trophy,
    description: "Your achievements, level, and the XP store.",
    group: "system",
  },
  {
    title: "Settings",
    href: "/settings",
    icon: Settings,
    description: "Configure Orbit to fit how you work.",
    group: "system",
  },
];

/** The sidebar's sections, each with its links. */
export const sidebarSections = navGroups
  .map((group) => ({ ...group, items: navItems.filter((item) => item.group === group.id) }))
  .filter((section) => section.items.length > 0);

/** A stable key for a link, used by the sidebar preference: the route without its slash. */
export function navItemKey(item: Pick<NavItem, "href">): string {
  return item.href === "/" ? "dashboard" : item.href.slice(1);
}

/** Every link can be hidden from the sidebar except the dashboard, Orbit's home. */
export function canHideNavItem(item: Pick<NavItem, "href">): boolean {
  return item.href !== "/";
}

/** Routes with their own page; every other item is rendered by the `[section]` placeholder. */
const dedicatedRoutes: ReadonlySet<string> = new Set([
  "/",
  "/tasks",
  "/reminders",
  "/shopping",
  "/calendar",
  "/habits",
  "/health",
  "/finance",
  "/notes",
  "/documents",
  "/watchlist",
  "/books",
  "/saved",
  "/places",
  "/trips",
  "/garage",
  "/people",
  "/assistant",
  "/automation",
  "/profile",
  "/settings",
]);

/** Section routes rendered by the `[section]` placeholder page. */
export const sectionItems = navItems.filter((item) => !dedicatedRoutes.has(item.href));

export function findSection(slug: string): NavItem | undefined {
  return sectionItems.find((item) => item.href === `/${slug}`);
}

export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
