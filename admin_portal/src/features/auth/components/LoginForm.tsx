import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, Lock, Mail } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/Button";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";
import { classifyLoginError, type LoginErrorKind } from "@/features/auth/api/authApi";
import { loginSchema, type LoginFormValues } from "@/features/auth/schemas/loginSchema";
import { useAuth } from "@/providers/auth-context";

const errorMessages: Record<LoginErrorKind, string> = {
  invalid: "Invalid email or password.",
  throttled: "Too many sign-in attempts. Please wait a minute and try again.",
  network: "Can't reach the RMS server. Check your connection and try again.",
  unknown: "Something went wrong while signing in. Please try again.",
};

export function LoginForm() {
  const { signIn } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setFormError(null);
    try {
      await signIn(values);
      // GuestRoute redirects to the dashboard (or the originally requested page).
    } catch (error) {
      setFormError(errorMessages[classifyLoginError(error)]);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="space-y-5">
      {formError && (
        <div
          role="alert"
          className="border-danger-600/25 bg-danger-50 text-danger-700 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm font-medium"
        >
          <CircleAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
          {formError}
        </div>
      )}

      <TextField
        label="Email address"
        type="email"
        autoComplete="username"
        inputMode="email"
        placeholder="you@company.com"
        icon={<Mail className="size-[1.1rem]" aria-hidden="true" />}
        error={errors.email?.message}
        {...register("email")}
      />

      <PasswordField
        label="Password"
        autoComplete="current-password"
        placeholder="Enter your password"
        icon={<Lock className="size-[1.1rem]" aria-hidden="true" />}
        error={errors.password?.message}
        {...register("password")}
      />

      <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
        {isSubmitting ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
