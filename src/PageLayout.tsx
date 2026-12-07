import { observer } from "mobx-react-lite";
import { Sidebar } from "./components/Sidebar";

/** The sidebar on the ground, the page in white beside it */
export const PageLayout = observer(({ children }: { children: React.ReactNode }) => (
  <div className="flex h-screen bg-ground">
    <Sidebar />
    <main className="flex min-w-0 grow flex-col overflow-auto border-l border-line bg-surface">
      {children}
    </main>
  </div>
));
