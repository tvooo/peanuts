import { ChevronLeft, ChevronRight } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { PageHeader } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { InflowOutflowChart } from "@/features/reports/InflowOutflowChart";
import { NetWorthChart } from "@/features/reports/NetWorthChart";
import { PageLayout } from "@/PageLayout";
import { useLedger } from "@/utils/useLedger";

export const ReportsPage = observer(() => {
  const { ledger } = useLedger();
  const navigate = useNavigate();
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());

  useEffect(() => {
    if (!ledger) {
      navigate("/");
      return;
    }
  }, [ledger, navigate]);

  if (!ledger) {
    return null;
  }

  return (
    <PageLayout>
      <PageHeader
        title="Reports"
        badges={
          <div className="flex items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Previous year"
              onClick={() => setCurrentYear((y) => y - 1)}
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-12 text-center text-lg font-semibold tabular-nums">
              {currentYear}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Next year"
              onClick={() => setCurrentYear((y) => y + 1)}
            >
              <ChevronRight />
            </Button>
            {currentYear !== new Date().getFullYear() && (
              <Button size="sm" onClick={() => setCurrentYear(new Date().getFullYear())}>
                This year
              </Button>
            )}
          </div>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6">
          <NetWorthChart ledger={ledger} year={currentYear} />
          <InflowOutflowChart ledger={ledger} year={currentYear} />
        </div>
      </div>
    </PageLayout>
  );
});

export default ReportsPage;
