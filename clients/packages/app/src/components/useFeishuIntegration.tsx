import { useEffect, useState } from "react";
import { FeishuProviderLogo } from "@tilde/ui/components/provider-brand-logos";
import { InputField } from "@tilde/ui/components/input";
import type {
  SettingsPanelItem,
  SettingsControl,
} from "@tilde/ui/components/settings-panel";
import { useTildeMessages } from "@tilde/i18n/react";
import { useCall, useTopic } from "@tilde/core-client";

/** Settings › Channels › Feishu: the core keeps the connection; this shows it and asks for changes. */
export function useFeishuIntegration(
  workspaceId: string | undefined,
  active: boolean
): SettingsPanelItem {
  const m = useTildeMessages();
  const call = useCall();
  const { value } = useTopic(
    active && workspaceId ? { topic: "feishu", workspace: workspaceId } : null
  );
  const state = value?.state;
  const error = value?.error ?? false;
  const busy = value?.busy ?? false;
  const [appId, setAppId] = useState("");
  const [appIdTouched, setAppIdTouched] = useState(false);
  const [appSecret, setAppSecret] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [encryptKey, setEncryptKey] = useState("");
  const connection = state?.connection;
  const sameStoredApp = Boolean(state?.app_id) && appId.trim() === state?.app_id;
  const secretReady =
    appSecret.trim() !== "" || (state?.app_configured === true && sameStoredApp);
  const verificationReady =
    verificationToken.trim() !== "" ||
    encryptKey.trim() !== "" ||
    state?.verification_configured === true;
  const canConnect = appId.trim() !== "" && secretReady && verificationReady;

  useEffect(() => {
    if (!appIdTouched && !appId && state?.app_id) setAppId(state.app_id);
  }, [appId, appIdTouched, state?.app_id]);

  const connect = () => {
    const id = appId.trim();
    if (busy || !workspaceId || !id) return;
    void call("feishu.connect", {
      workspace: workspaceId,
      app_id: id,
      ...(appSecret.trim() ? { app_secret: appSecret.trim() } : {}),
      ...(verificationToken.trim()
        ? { verification_token: verificationToken.trim() }
        : {}),
      ...(encryptKey.trim() ? { encrypt_key: encryptKey.trim() } : {}),
    }).then(
      () => {
        setAppSecret("");
        setVerificationToken("");
        setEncryptKey("");
      },
      // The core says it failed (`error`) and offers Refresh.
      () => undefined
    );
  };
  const refresh = () => {
    if (busy || !workspaceId) return;
    void call("feishu.refresh", { workspace: workspaceId }).then(
      () => undefined,
      () => undefined
    );
  };
  const disconnect = () => {
    if (busy || !workspaceId) return;
    void call("feishu.disconnect", { workspace: workspaceId }).then(
      () => undefined,
      () => undefined
    );
  };
  const reconnect = () => {
    if (busy || !workspaceId || !state?.app_id) return;
    void call("feishu.connect", {
      workspace: workspaceId,
      app_id: state.app_id,
    }).then(
      () => undefined,
      () => undefined
    );
  };

  // The subtitle reports only trouble or progress.
  let description: string | undefined;
  if (error) description = m.settings_feishu_failed();
  else if (!state) description = m.settings_telegram_loading();
  else if (connection && !connection.connection_active)
    description = m.settings_telegram_repair_required();
  else if (!connection && state && !canConnect)
    description = m.settings_feishu_credentials_required();
  else if (!connection) description = m.settings_feishu_setup();

  let control: SettingsControl;
  if (connection)
    control = {
      type: "menu",
      label: m.settings_telegram_manage(),
      disabled: busy,
      items: [
        ...(state?.app_id
          ? [
              {
                id: "reconnect",
                label: m.settings_telegram_reconnect(),
                onPress: reconnect,
              },
            ]
          : []),
        {
          id: "disconnect",
          label: m.settings_telegram_disconnect(),
          tone: "destructive" as const,
          onPress: disconnect,
        },
        { id: "refresh", label: m.settings_imessage_refresh(), onPress: refresh },
      ],
    };
  else
    control = {
      type: "button",
      label: error ? m.settings_imessage_refresh() : m.settings_telegram_connect(),
      disabled: busy || !workspaceId || (!error && !state) || !canConnect,
      onPress: error ? refresh : connect,
    };

  let status: NonNullable<SettingsPanelItem["integration"]>["status"];
  if (error || (connection && !connection.connection_active)) {
    status = { label: m.settings_telegram_needs_attention(), color: "warning" };
  } else if (connection?.connection_active) {
    status = { label: m.settings_telegram_connected(), color: "success" };
  } else {
    status = { label: m.settings_telegram_disconnected(), color: "gray" };
  }

  return {
    id: "feishu.connection",
    title: m.settings_feishu(),
    icon: <FeishuProviderLogo />,
    ...(description ? { description } : {}),
    descriptionLoading: !error && !state,
    control,
    keywords: ["Feishu", "Lark", "飞书"],
    integration: {
      status,
      content: connection ? (
        <div className="space-y-md">
          <p className="text-sm leading-5 text-tertiary">{m.settings_feishu_setup()}</p>
          {connection.webhook_url ? (
            <InputField
              label={m.settings_feishu_webhook()}
              value={connection.webhook_url}
              readOnly
              onChange={() => undefined}
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : null}
        </div>
      ) : (
        <div className="space-y-md">
          <div className="grid gap-md sm:grid-cols-2">
            <InputField
              label={m.settings_feishu_app_id()}
              aria-label={m.settings_feishu_app_id()}
              value={appId}
              onChange={(event) => {
                setAppIdTouched(true);
                setAppId(event.target.value);
              }}
              disabled={busy}
              autoComplete="off"
            />
            <InputField
              label={m.settings_feishu_app_secret()}
              aria-label={m.settings_feishu_app_secret()}
              hint={m.settings_feishu_secret_hint()}
              type="password"
              value={appSecret}
              onChange={(event) => setAppSecret(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
            <InputField
              label={m.settings_feishu_verification_token()}
              aria-label={m.settings_feishu_verification_token()}
              hint={m.settings_feishu_verification_hint()}
              value={verificationToken}
              onChange={(event) => setVerificationToken(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
            <InputField
              label={m.settings_feishu_encrypt_key()}
              aria-label={m.settings_feishu_encrypt_key()}
              type="password"
              value={encryptKey}
              onChange={(event) => setEncryptKey(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
          </div>
        </div>
      ),
      details: connection
        ? [
            {
              label: m.settings_feishu_app(),
              value: connection.app_name || connection.app_id,
            },
            { label: "App ID", value: connection.app_id },
          ]
        : [],
      note: m.settings_feishu_scope(),
    },
  };
}
