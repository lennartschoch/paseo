import Copy from "lucide-react-native/icons/copy";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useStore } from "zustand";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-context";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { answerOidcConfirm, oidcConfirmStore } from "./oidc-confirm-dialog";

// FORK(oidc): confirmation sheet shown before redirecting to a host's OIDC provider,
// with an action to copy the sign-in URL instead of opening it. Mount once at the app root.
// See .fork/README.md.

export function OidcConfirmSheet() {
  const { t } = useTranslation();
  const toast = useToast();
  const pending = useStore(oidcConfirmStore, (state) => state.pending);
  const request = pending?.request ?? null;

  const handleCancel = useCallback(() => answerOidcConfirm("cancel"), []);
  const handleContinue = useCallback(() => answerOidcConfirm("continue"), []);
  const handleCopyUrl = useCallback(() => {
    if (!request) return;
    void (async () => {
      try {
        await copyToClipboard(request.authorizationUrl);
        toast.copied(t("oidc.confirm.urlLabel"));
        answerOidcConfirm("copy");
      } catch {
        toast.error(t("oidc.errors.copyFailed"));
      }
    })();
  }, [request, t, toast]);

  const header = useMemo<SheetHeader>(() => ({ title: t("oidc.confirm.title") }), [t]);

  if (!request) return null;

  return (
    <AdaptiveModalSheet header={header} visible onClose={handleCancel} testID="oidc-confirm-sheet">
      <Text style={styles.message}>
        {t("oidc.confirm.message", {
          host: request.host,
          provider: request.provider,
        })}
      </Text>
      <View style={styles.actions}>
        <View style={styles.primaryActions}>
          <Button
            variant="secondary"
            style={FLEX_1_STYLE}
            onPress={handleCancel}
            testID="oidc-confirm-cancel"
          >
            {t("oidc.confirm.cancel")}
          </Button>
          <Button
            variant="default"
            style={FLEX_1_STYLE}
            onPress={handleContinue}
            testID="oidc-confirm-continue"
          >
            {t("oidc.confirm.continue")}
          </Button>
        </View>
        <Button
          variant="outline"
          leftIcon={Copy}
          onPress={handleCopyUrl}
          testID="oidc-confirm-copy-url"
        >
          {t("oidc.confirm.copyUrl")}
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  message: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  actions: {
    gap: theme.spacing[2],
    marginTop: theme.spacing[4],
  },
  primaryActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));

const FLEX_1_STYLE = { flex: 1 } as const;
