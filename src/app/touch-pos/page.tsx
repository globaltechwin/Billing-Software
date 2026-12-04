import { Suspense } from "react";
import TouchPOSPage from "@/components/touch-pos/TouchPOSPage";

export default function TouchPosPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <TouchPOSPage />
    </Suspense>
  );
}