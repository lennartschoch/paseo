import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";
import { CameraView, useCameraPermissions } from "expo-camera";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { decodeQrCode } from "./decode-qr-code";
import { openPairScan, type PairScanState } from "./pair-scan-model";
import { getIsElectron, isWeb } from "@/constants/platform";
import { resolveHostRefusal } from "@/hosts/host-refusal";
import { HostRefusalBody } from "@/hosts/host-refusal-body";
import { PairLinkModal } from "./pair-link-modal";
import { Button } from "@/components/ui/button";

// FORK(unified-push): poll silent stills for jsqr decoding (ML Kit barcode scanner is stripped).
const QR_SCAN_INTERVAL_MS = 700;
const QR_FIRST_SCAN_DELAY_MS = 350;

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  body: {
    flex: 1,
    paddingHorizontal: theme.spacing[6],
  },
  cameraWrap: {
    flex: 1,
    overflow: "hidden",
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surface2,
  },
  camera: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
  },
  scanFrame: {
    width: 260,
    height: 260,
  },
  corner: {
    position: "absolute",
    width: 36,
    height: 36,
    borderColor: theme.colors.accent,
  },
  cornerTL: {
    left: 0,
    top: 0,
    borderLeftWidth: 4,
    borderTopWidth: 4,
    borderTopLeftRadius: 12,
  },
  cornerTR: {
    right: 0,
    top: 0,
    borderRightWidth: 4,
    borderTopWidth: 4,
    borderTopRightRadius: 12,
  },
  cornerBL: {
    left: 0,
    bottom: 0,
    borderLeftWidth: 4,
    borderBottomWidth: 4,
    borderBottomLeftRadius: 12,
  },
  cornerBR: {
    right: 0,
    bottom: 0,
    borderRightWidth: 4,
    borderBottomWidth: 4,
    borderBottomRightRadius: 12,
  },
  scanAgainButton: {
    marginTop: theme.spacing[6],
  },
  helperText: {
    marginTop: theme.spacing[6],
    color: theme.colors.foregroundMuted,
    textAlign: "center",
    fontSize: theme.fontSize.base,
  },
  refusalBox: {
    marginTop: theme.spacing[4],
    paddingHorizontal: theme.spacing[4],
    alignItems: "center",
    gap: theme.spacing[1],
  },
  permissionCard: {
    marginTop: theme.spacing[6],
    padding: theme.spacing[6],
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surface2,
    gap: theme.spacing[4],
  },
  permissionTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
  },
  permissionBody: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  permissionButton: {
    alignSelf: "flex-start",
    paddingHorizontal: theme.spacing[6],
    paddingVertical: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.palette.blue[500],
  },
  permissionButtonText: {
    color: theme.colors.palette.white,
    fontWeight: theme.fontWeight.semibold,
  },
}));

export function PairScanContent({
  onConnected,
  onClose,
}: {
  onConnected: (serverId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const [scan] = useState(() =>
    openPairScan({
      importConnectionLink: (link) => getHostRuntimeStore().importConnectionLink(link, "hostRoot"),
      onConnected,
    }),
  );
  const scanState = useSyncExternalStore(scan.subscribe, scan.getState, scan.getState);
  useEffect(() => () => scan.close(), [scan]);

  useEffect(() => {
    if (isWeb) return;
    if (permission && permission.granted) return;
    void requestPermission().catch(() => undefined);
  }, [permission, requestPermission]);

  const granted = Boolean(permission?.granted);

  // FORK(unified-push): capture silent stills and decode QR codes in JS (no ML Kit).
  useEffect(() => {
    if (isWeb || !granted || !cameraReady || scanState.status !== "scanning") {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const attempt = async () => {
      if (cancelled) return;
      try {
        const photo = await cameraRef.current?.takePictureAsync({
          quality: 0.6,
          shutterSound: false,
        });
        const data = photo && !cancelled ? await decodeQrCode(photo.uri) : null;
        if (data && !cancelled) {
          scan.scan(data);
          return;
        }
      } catch {
        // Ignore transient camera or decode errors and retry on the next tick.
      }
      if (!cancelled) {
        timer = setTimeout(() => {
          void attempt();
        }, QR_SCAN_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => {
      void attempt();
    }, QR_FIRST_SCAN_DELAY_MS);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [cameraReady, granted, scan, scanState.status]);

  const handleCameraReady = useCallback(() => {
    setCameraReady(true);
  }, []);

  const savePasswordPairing = useCallback(
    ({ serverId }: { serverId: string }) => onConnected(serverId),
    [onConnected],
  );
  const handleRequestPermission = useCallback(() => {
    void requestPermission();
  }, [requestPermission]);

  const bodyStyle = useMemo(
    () => [styles.body, { paddingBottom: insets.bottom + 24 }],
    [insets.bottom],
  );

  if (isWeb) {
    return (
      <View style={styles.container}>
        <View style={bodyStyle}>
          <View style={styles.permissionCard}>
            <Text style={styles.permissionTitle}>{t("pairing.scan.webUnavailableTitle")}</Text>
            <Text style={styles.permissionBody}>{t("pairing.scan.webUnavailableBody")}</Text>
            <Button style={styles.permissionButton} onPress={onClose}>
              <Text style={styles.permissionButtonText}>{t("common.actions.back")}</Text>
            </Button>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={bodyStyle}>
        {!granted ? (
          <View style={styles.permissionCard}>
            <Text style={styles.permissionTitle}>{t("pairing.scan.cameraPermissionTitle")}</Text>
            <Text style={styles.permissionBody}>{t("pairing.scan.cameraPermissionBody")}</Text>
            <Button style={styles.permissionButton} onPress={handleRequestPermission}>
              <Text style={styles.permissionButtonText}>{t("pairing.scan.grantPermission")}</Text>
            </Button>
          </View>
        ) : (
          <View style={styles.cameraWrap}>
            <CameraView
              ref={cameraRef}
              style={styles.camera}
              facing="back"
              animateShutter={false}
              onCameraReady={handleCameraReady}
            />
            <View style={styles.overlay} pointerEvents="box-none">
              <View style={styles.scanFrame}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>
              {scanState.status === "pairing" ? (
                <Text style={styles.helperText}>{t("pairing.scan.pairing")}</Text>
              ) : null}
              <PairScanStoppedError scanState={scanState} />
              {scanState.status === "stopped" ? (
                <Button
                  style={styles.scanAgainButton}
                  onPress={scan.scanAgain}
                  testID="pair-scan-again"
                >
                  {t("pairing.connectionMethods.scanQr.title")}
                </Button>
              ) : null}
            </View>
          </View>
        )}
      </View>
      <PairLinkModal
        visible={scanState.status === "passwordRequired"}
        passwordRequired={
          scanState.status === "passwordRequired" ? scanState.passwordRequired : undefined
        }
        onClose={scan.closePassword}
        onSaved={savePasswordPairing}
      />
    </View>
  );
}

function PairScanStoppedError({ scanState }: { scanState: PairScanState }) {
  const { t } = useTranslation();
  if (scanState.status !== "stopped") return null;
  if (scanState.helloRejection) {
    const presentation = resolveHostRefusal({
      rejection: scanState.helloRejection,
      hostName: scanState.hostName ?? "host",
      t,
      canUpdateApp: getIsElectron(),
      canScanQr: !isWeb,
    });
    return (
      <View style={styles.refusalBox} testID="pair-scan-refusal">
        <Text style={styles.helperText}>{presentation.title}</Text>
        <HostRefusalBody
          presentation={presentation}
          centered
          numberOfLines={3}
          testIDPrefix="pair-scan-refusal"
        />
      </View>
    );
  }
  if (!scanState.error) return null;
  return (
    <Text style={styles.helperText} dataDetectorType="none">
      {scanState.error}
    </Text>
  );
}
