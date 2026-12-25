import { Suspense } from "react";
import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <div data-anim="page" className="min-h-screen flex items-center justify-center bg-[#f8fafc] px-4 py-8">
      <Suspense fallback={<div className="text-[#4b5563]">Loading...</div>}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
