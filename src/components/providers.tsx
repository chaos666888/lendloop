"use client";

import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { createContext, useContext, useMemo, type ReactNode } from "react";

const EnvConfiguredContext = createContext(false);

export function useEnvConfigured(): boolean {
  return useContext(EnvConfiguredContext);
}

export function Providers({ children }: { children: ReactNode }) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  const clerkPublishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();

  const convexClient = useMemo(
    () => (convexUrl ? new ConvexReactClient(convexUrl) : null),
    [convexUrl],
  );

  if (!convexClient || !clerkPublishableKey) {
    return (
      <EnvConfiguredContext.Provider value={false}>
        {children}
      </EnvConfiguredContext.Provider>
    );
  }

  return (
    <EnvConfiguredContext.Provider value={true}>
      <ClerkProvider publishableKey={clerkPublishableKey}>
        <ConvexProviderWithClerk client={convexClient} useAuth={useAuth}>
          {children}
        </ConvexProviderWithClerk>
      </ClerkProvider>
    </EnvConfiguredContext.Provider>
  );
}
