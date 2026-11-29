import Link from "next/link";
import { requireAppUser } from "@/server/auth/session";
import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { getActiveBrand } from "@/server/brands/active-brand";
import { SignOutButton } from "@/components/sign-out-button";
import { Badge } from "@/components/ui/card";
import { BrandSwitcher } from "./brand-switcher";
import { unreadCount } from "@/server/crm/queries";

export default async function OrgLayout({ children, params }: LayoutProps<"/[org]">) {
  const session = await requireAppUser();
  const { org: slug } = await params;
  const org = await getOrgBySlug(slug);
  const [{ brands, active }, canManageMembers, canManageSettings, canReadCrm, canReadJobs, canManageChecks, unread] =
    await Promise.all([
      getActiveBrand(org.id),
      hasPerm(org.id, "members.manage"),
      hasPerm(org.id, "settings.manage"),
      hasPerm(org.id, "crm.read"),
      hasPerm(org.id, "jobs.read"),
      hasPerm(org.id, "checks.manage"),
      unreadCount(org.id),
    ]);

  // Everyday work stays in the bar; everything else lives under More (Slim 1). No route was removed.
  const main = [
    { href: `/${slug}/dashboard`, label: "Home", show: true },
    { href: `/${slug}/jobs`, label: "Jobs", show: canReadJobs },
    { href: `/${slug}/inbox`, label: unread > 0 ? `Inbox (${unread})` : "Inbox", show: true },
  ];
  const more = [
    {
      group: "Work",
      links: [
        { href: `/${slug}/crm/deals`, label: "CRM", show: canReadCrm },
        { href: `/${slug}/tasks`, label: "Tasks", show: canReadCrm },
        { href: `/${slug}/review-queue`, label: "Review queue", show: canReadJobs },
        { href: `/${slug}/outbox`, label: "Outbox", show: canReadJobs },
      ],
    },
    {
      group: "Settings",
      links: [
        { href: `/${slug}/settings/org`, label: "Org settings", show: canManageSettings },
        { href: `/${slug}/settings/brands`, label: "Brands", show: true },
        { href: `/${slug}/settings/members`, label: "Members", show: canManageMembers },
        { href: `/${slug}/settings/forms`, label: "Forms", show: canManageSettings },
        { href: `/${slug}/settings/import-guard`, label: "Import guard", show: canManageSettings },
        { href: `/${slug}/settings/checks`, label: "Checks", show: canManageChecks },
        { href: `/${slug}/settings/ai`, label: "AI", show: canManageSettings },
      ],
    },
  ]
    .map((g) => ({ ...g, links: g.links.filter((l) => l.show) }))
    .filter((g) => g.links.length > 0);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <Link href={`/${slug}/dashboard`} className="font-semibold">
            Ops Hub
          </Link>
          <span className="text-sm text-muted-foreground">{org.name}</span>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <BrandSwitcher orgSlug={slug} brands={brands.map((b) => ({ id: b.id, name: b.name }))} active={active} />
            <span className="text-xs text-muted-foreground" data-testid="whoami">
              {session.email}
            </span>
            {org.role && <Badge data-testid="role">{org.role}</Badge>}
            <SignOutButton />
          </div>
        </div>
        <nav className="mx-auto flex w-full max-w-6xl items-center gap-4 px-4 pb-2 text-sm" aria-label="Main">
          {main
            .filter((n) => n.show)
            .map((n) => (
              <Link key={n.href} href={n.href} className="text-muted-foreground hover:text-foreground">
                {n.label}
              </Link>
            ))}
          <details className="relative" data-testid="more-menu">
            <summary className="cursor-pointer list-none text-muted-foreground hover:text-foreground">More ▾</summary>
            <div className="absolute left-0 z-20 mt-2 w-56 space-y-3 rounded-md border border-border bg-card p-3 shadow-md">
              {more.map((g) => (
                <div key={g.group}>
                  <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.group}</p>
                  <ul className="space-y-1">
                    {g.links.map((l) => (
                      <li key={l.href}>
                        <Link href={l.href} className="block rounded px-1 py-0.5 hover:bg-muted">
                          {l.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
