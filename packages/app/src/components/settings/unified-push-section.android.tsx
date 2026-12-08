// FORK(unified-push): Android Settings section for selecting and configuring a UnifiedPush distributor (e.g. ntfy).
import { AppearanceText as Text } from "@/appearance/text";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, View } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import RotateCw from "lucide-react-native/icons/rotate-cw";
import { SettingsSection } from "@/components/settings/headings/settings-section";
import { Button } from "@/components/ui/button";
import {
  formatUnifiedPushEndpointHost,
  getUnifiedPushDistributor,
  getUnifiedPushDistributorLabel,
  getUnifiedPushDistributors,
  getUnifiedPushEndpoint,
  isUnifiedPushSupported,
  openUnifiedPushDistributor,
  pickUnifiedPushDistributor,
  registerWithUnifiedPushDistributor,
  subscribeUnifiedPushEndpoint,
} from "@/push-notifications/unified-push";
import { settingsStyles } from "@/styles/settings";

const ThemedRotateCw = withUnistyles(RotateCw, (theme) => ({
  size: theme.iconSize.md,
  color: theme.colors.foregroundMuted,
}));

interface UnifiedPushSnapshot {
  distributor: string | null;
  endpoint: string | null;
  distributors: string[];
}

function readSnapshot(): UnifiedPushSnapshot {
  return {
    distributor: getUnifiedPushDistributor(),
    endpoint: getUnifiedPushEndpoint(),
    distributors: getUnifiedPushDistributors(),
  };
}

interface DistributorRowProps {
  distributor: string;
  isSelected: boolean;
  onSelect: (distributor: string) => void;
  onOpen: (distributor: string) => void;
}

function DistributorRow({ distributor, isSelected, onSelect, onOpen }: DistributorRowProps) {
  const { t } = useTranslation();
  const label = getUnifiedPushDistributorLabel(distributor);

  const handlePress = useCallback(() => {
    if (isSelected) {
      onOpen(distributor);
    } else {
      onSelect(distributor);
    }
  }, [distributor, isSelected, onOpen, onSelect]);

  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{label}</Text>
        <Text style={settingsStyles.rowHint}>
          {isSelected
            ? t("unifiedPush.distributorActive", { packageName: distributor })
            : distributor}
        </Text>
      </View>
      <Button
        variant="outline"
        onPress={handlePress}
        testID={`unified-push-distributor-${distributor}`}
      >
        {isSelected ? t("unifiedPush.openAction") : t("unifiedPush.useAction")}
      </Button>
    </View>
  );
}

export function UnifiedPushSection() {
  const { t } = useTranslation();
  const supported = isUnifiedPushSupported();
  const [snapshot, setSnapshot] = useState<UnifiedPushSnapshot>(() =>
    supported ? readSnapshot() : { distributor: null, endpoint: null, distributors: [] },
  );

  const refresh = useCallback(() => {
    if (!supported) return;
    setSnapshot(readSnapshot());
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    const unsubscribeEndpoint = subscribeUnifiedPushEndpoint(() => {
      setSnapshot(readSnapshot());
    });
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        setSnapshot(readSnapshot());
      }
    });
    return () => {
      unsubscribeEndpoint();
      appStateSub.remove();
    };
  }, [supported]);

  const handlePickDistributor = useCallback(() => {
    pickUnifiedPushDistributor();
  }, []);

  const handleSelectDistributor = useCallback((distributor: string) => {
    registerWithUnifiedPushDistributor(distributor);
    openUnifiedPushDistributor(distributor);
    setSnapshot(readSnapshot());
  }, []);

  const handleOpenDistributor = useCallback((distributor: string) => {
    openUnifiedPushDistributor(distributor);
  }, []);

  const refreshIcon = useMemo(() => <ThemedRotateCw />, []);
  const refreshButton = useMemo(
    () => (
      <Button
        variant="ghost"
        leftIcon={refreshIcon}
        onPress={refresh}
        accessibilityLabel={t("unifiedPush.refreshAccessibility")}
        testID="unified-push-refresh-button"
      >
        {t("unifiedPush.refreshAction")}
      </Button>
    ),
    [refresh, refreshIcon, t],
  );

  if (!supported) {
    return null;
  }

  const activeLabel = snapshot.distributor
    ? getUnifiedPushDistributorLabel(snapshot.distributor)
    : null;

  const statusTitle = activeLabel ?? t("unifiedPush.noneSelected");
  let statusHint = t("unifiedPush.noneSelectedHint");
  if (snapshot.endpoint) {
    statusHint = t("unifiedPush.connectedHint", {
      host: formatUnifiedPushEndpointHost(snapshot.endpoint),
    });
  } else if (snapshot.distributor) {
    statusHint = t("unifiedPush.pendingHint");
  }

  return (
    <SettingsSection
      title={t("unifiedPush.title")}
      trailing={refreshButton}
      testID="notifications-unified-push-section"
    >
      <View style={settingsStyles.card} testID="notifications-unified-push-card">
        <View style={settingsStyles.row}>
          <View style={settingsStyles.rowContent}>
            <Text style={settingsStyles.rowTitle}>{statusTitle}</Text>
            <Text style={settingsStyles.rowHint}>{statusHint}</Text>
          </View>
          {snapshot.distributors.length > 0 ? (
            <Button
              variant="outline"
              onPress={handlePickDistributor}
              testID="unified-push-pick-button"
            >
              {t("unifiedPush.chooseAction")}
            </Button>
          ) : null}
        </View>
        {snapshot.distributors.length === 0 ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <View style={settingsStyles.rowContent}>
              <Text style={settingsStyles.rowHint} testID="unified-push-empty">
                {t("unifiedPush.noDistributorsHint")}
              </Text>
            </View>
          </View>
        ) : (
          snapshot.distributors.map((distributor) => (
            <DistributorRow
              key={distributor}
              distributor={distributor}
              isSelected={snapshot.distributor === distributor}
              onSelect={handleSelectDistributor}
              onOpen={handleOpenDistributor}
            />
          ))
        )}
      </View>
    </SettingsSection>
  );
}
