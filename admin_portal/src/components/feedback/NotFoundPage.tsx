import { ArrowRight, Compass } from "lucide-react";
import { Link } from "react-router";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        icon={Compass}
        title="Page not found"
        description="This address doesn't match any page in the admin portal."
        action={
          <Link
            to="/"
            className="text-brand-700 inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
          >
            Back to dashboard <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        }
        className="py-16"
      />
    </Card>
  );
}
