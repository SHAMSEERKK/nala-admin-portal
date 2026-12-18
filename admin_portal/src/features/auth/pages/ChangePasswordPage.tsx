import { Button } from "@/components/ui/Button";
import { ChangePasswordForm } from "@/features/auth/components/ChangePasswordForm";
import { useAuth } from "@/providers/auth-context";

/** Shown instead of the portal while someone still has a temporary password. */
export function ChangePasswordPage() {
  const { signOut } = useAuth();
  return (
    <main className="bg-canvas grid min-h-dvh place-items-center p-4">
      <div className="border-line bg-surface shadow-card w-full max-w-[420px] rounded-2xl border p-6 sm:p-8">
        <h1 className="text-ink text-xl font-bold">Choose your own password</h1>
        <p className="text-muted mt-1.5 mb-6 text-sm">
          You signed in with a temporary password. Replace it to continue.
        </p>
        <ChangePasswordForm />
        <Button variant="ghost" className="mt-2 w-full" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </main>
  );
}
