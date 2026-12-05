import { observer } from "mobx-react-lite";
import { Sidebar } from "./components/Sidebar";

export const PageLayout = observer(({ children }: { children: React.ReactNode }) => {
  return (
    <div className="flex h-screen">
      <Sidebar />
      <main className="flex min-w-0 grow flex-col overflow-auto">{children}</main>
    </div>
  );
});
