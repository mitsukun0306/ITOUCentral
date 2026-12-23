import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { countNotifications } from "@/lib/notifications";
import { showRouletteMenu } from "@/lib/roulette-campaign";
import { Sidebar } from "./Sidebar";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const [notifCount, showRoulette] = await Promise.all([
    countNotifications(user),
    showRouletteMenu(user),
  ]);

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <Sidebar user={user} notifCount={notifCount} showRoulette={showRoulette} />
      <main className="flex-1 min-w-0 p-4 md:p-8 print:p-0">
        <div className="max-w-6xl mx-auto">{children}</div>
      </main>
    </div>
  );
}
