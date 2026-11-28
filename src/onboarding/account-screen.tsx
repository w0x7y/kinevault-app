import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText, DocumentTitle } from "../components/ui";
import { Icon } from "../components/icon";
import { ModalSheet } from "../components/modal-sheet";
import { SegmentedControl } from "../components/segmented-control";
import { Tappable } from "../components/tappable";
import { useTheme } from "../theme/provider";
import { fonts, radius, spacing } from "../theme/tokens";
import { AppButton } from "../components/button";
import { InlineMessage } from "../components/inline-message";
import { TextField, inputSurface } from "../components/text-field";
import { KineStage } from "./kine";
import { useAccount } from "../account/provider";
import {
  securityQuestionPrompt,
  securityQuestions,
  type SecurityQuestionId,
} from "../account/security-questions";
import { TurnstileWidget, type TurnstileAction } from "../account/turnstile";
import { turnstileSiteKey } from "../account/turnstile-config";

type Mode = "create" | "login" | "recover";

export function AccountScreen({
  onBack,
  initialMode = "create",
}: {
  onBack: () => void;
  initialMode?: "create" | "login";
}) {
  const { colors } = useTheme();
  const compact = useWindowDimensions().height < 720;
  const account = useAccount();
  const { busy, error, notice, clearFeedback } = account;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [questionId, setQuestionId] = useState<SecurityQuestionId>(securityQuestions[0].id);
  const [questionPickerOpen, setQuestionPickerOpen] = useState(false);
  const [securityAnswer, setSecurityAnswer] = useState("");
  const [recoveryQuestion, setRecoveryQuestion] = useState<SecurityQuestionId | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null);

  const captchaEnabled = turnstileSiteKey() !== null;
  const captchaAction: TurnstileAction =
    mode === "create"
      ? "signup"
      : mode === "login"
        ? "login"
        : recoveryQuestion
          ? "reset-password"
          : "reset-lookup";

  const title =
    mode === "create"
      ? "Create your account"
      : mode === "login"
        ? "Welcome back"
        : "Reset your password";

  const resetCaptcha = useCallback(() => {
    setCaptchaToken(null);
    setCaptchaReset((count) => count + 1);
  }, []);

  const changeMode = useCallback(
    (next: Mode, keepNotice = false) => {
      Keyboard.dismiss();
      setPassword("");
      setConfirmPassword("");
      setSecurityAnswer("");
      setRecoveryQuestion(null);
      setLocalError(null);
      if (!keepNotice) clearFeedback();
      setMode(next);
      resetCaptcha();
    },
    [clearFeedback, resetCaptcha],
  );

  async function submit() {
    Keyboard.dismiss();
    if (busy) return;
    setLocalError(null);
    if (captchaEnabled && !captchaToken) {
      setLocalError("Complete the security check before continuing.");
      return;
    }
    const token = captchaToken ?? undefined;
    if (mode === "recover") {
      if (!recoveryQuestion) {
        const found = await account.lookupSecurityQuestion(username, token);
        resetCaptcha();
        if (found) setRecoveryQuestion(found);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError("The passwords don't match.");
        return;
      }
      const updated = await account.resetPasswordWithQuestion(
        username,
        securityAnswer,
        password,
        token,
      );
      resetCaptcha();
      setPassword("");
      setConfirmPassword("");
      if (updated) changeMode("login", true);
      return;
    }
    if (mode === "login") {
      await account.signIn(username, password, token);
      resetCaptcha();
      setPassword("");
      return;
    }
    await account.signUp(username, password, { questionId, answer: securityAnswer }, token);
    resetCaptcha();
    setPassword("");
  }

  function leave(action: () => void) {
    Keyboard.dismiss();
    setUsername("");
    setPassword("");
    setConfirmPassword("");
    setSecurityAnswer("");
    setRecoveryQuestion(null);
    setLocalError(null);
    action();
  }

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (Platform.OS === "web") {
      const heading = document.getElementById("account-title");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    } else {
      AccessibilityInfo.announceForAccessibility(title);
    }
  }, [title]);

  const shownError = localError ?? error;
  useEffect(() => {
    if (shownError) AccessibilityInfo.announceForAccessibility(shownError);
  }, [shownError]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (busy) return true;
      if (questionPickerOpen) {
        setQuestionPickerOpen(false);
        return true;
      }
      if (mode === "recover") changeMode("login");
      else leave(onBack);
      return true;
    });
    return () => subscription.remove();
  }, [busy, mode, onBack, changeMode, questionPickerOpen]);

  const feedback = (
    <>
      {shownError && <InlineMessage>{shownError}</InlineMessage>}
      {notice && (
        <View
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: "row",
            gap: spacing.sm,
            padding: spacing.md,
            borderRadius: radius.control,
            backgroundColor: colors.brandSoft,
          }}
        >
          <Icon name="check" size={17} color={colors.brand} style={{ marginTop: 2 }} />
          <AppText variant="label" style={{ flexShrink: 1, fontFamily: fonts.medium }}>
            {notice}
          </AppText>
        </View>
      )}
      {!account.configured && (
        <InlineMessage>
          Account connection is unavailable. Please configure Supabase and restart Kine Track.
        </InlineMessage>
      )}
    </>
  );

  const selectedPrompt = securityQuestionPrompt(questionId);

  return (
    <SafeAreaView testID="account-screen" style={{ flex: 1, backgroundColor: colors.background }}>
      <DocumentTitle title={title} />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            width: "100%",
            maxWidth: 480,
            alignSelf: "center",
            paddingHorizontal: spacing.gutter,
            paddingTop: spacing.sm,
            paddingBottom: spacing.xl,
          }}
        >
          <View style={{ minHeight: 44, alignItems: "flex-start" }}>
            {mode !== "recover" && (
              <AppButton
                label="Back"
                size="compact"
                icon="chevron-left"
                disabled={busy}
                onPress={() => leave(onBack)}
              />
            )}
          </View>
          <View style={{ flexGrow: 1, justifyContent: "center", gap: spacing.lg }}>
            <View style={{ alignItems: "center", gap: spacing.md }}>
              <KineStage size={compact ? 96 : 116} pose="welcome" />
              <View style={{ alignItems: "center", gap: spacing.xs }}>
                <AppText
                  nativeID="account-title"
                  accessibilityRole="header"
                  variant="title"
                  style={{ textAlign: "center", outlineWidth: 0, outlineStyle: "solid" }}
                >
                  {title}
                </AppText>
                <AppText muted style={{ textAlign: "center" }}>
                  {mode === "recover"
                    ? recoveryQuestion
                      ? "Answer your security question to choose a new password."
                      : "Enter your username to find your security question."
                    : mode === "login"
                      ? "Log in to your Kine Track account."
                      : "A Kine Track account for your tracking journey."}
                </AppText>
              </View>
            </View>

            <View style={{ gap: spacing.lg }}>
              {mode !== "recover" && (
                <SegmentedControl
                  label="Account options"
                  semantics="tabs"
                  options={[
                    { value: "create", label: "Sign up" },
                    { value: "login", label: "Log in" },
                  ]}
                  value={mode}
                  disabled={busy}
                  onChange={(next) => changeMode(next)}
                />
              )}

              <View style={{ gap: spacing.md }}>
                <TextField
                  size="large"
                  label="Username"
                  value={username}
                  onChange={(value) => {
                    setUsername(value);
                    setLocalError(null);
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  disabled={busy || (mode === "recover" && recoveryQuestion !== null)}
                  placeholder="your_username"
                  description={
                    mode === "create"
                      ? "3 to 24 letters, numbers, dots, hyphens or underscores."
                      : undefined
                  }
                  onSubmit={() => {
                    if (mode === "recover" && !recoveryQuestion) void submit();
                  }}
                />

                {mode === "recover" && recoveryQuestion && (
                  <>
                    <View
                      style={{
                        gap: spacing.xs,
                        padding: spacing.md,
                        borderRadius: radius.control,
                        backgroundColor: colors.muted,
                      }}
                    >
                      <AppText variant="caption" muted>
                        Security question
                      </AppText>
                      <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
                        {securityQuestionPrompt(recoveryQuestion)}
                      </AppText>
                    </View>
                    <TextField
                      size="large"
                      label="Security answer"
                      value={securityAnswer}
                      onChange={(value) => {
                        setSecurityAnswer(value);
                        setLocalError(null);
                      }}
                      autoCorrect={false}
                      disabled={busy}
                      placeholder="Your answer"
                    />
                    <TextField
                      size="large"
                      label="New password"
                      value={password}
                      onChange={(value) => {
                        setPassword(value);
                        setLocalError(null);
                      }}
                      kind="password"
                      revealable
                      autoComplete="new-password"
                      disabled={busy}
                      description="Use at least 10 characters."
                    />
                    <TextField
                      size="large"
                      label="Confirm new password"
                      value={confirmPassword}
                      onChange={(value) => {
                        setConfirmPassword(value);
                        setLocalError(null);
                      }}
                      kind="password"
                      revealable
                      autoComplete="new-password"
                      disabled={busy}
                      onSubmit={() => void submit()}
                    />
                  </>
                )}

                {mode !== "recover" && (
                  <View style={{ gap: spacing.xs }}>
                    <TextField
                      size="large"
                      key={mode}
                      label="Password"
                      value={password}
                      onChange={(value) => {
                        setPassword(value);
                        setLocalError(null);
                      }}
                      kind="password"
                      revealable
                      autoComplete={mode === "create" ? "new-password" : "current-password"}
                      disabled={busy}
                      onSubmit={() => {
                        if (mode === "login") void submit();
                      }}
                    />
                    {mode === "create" && (
                      <AppText variant="caption" muted>
                        Use at least 10 characters.
                      </AppText>
                    )}
                    {mode === "login" && (
                      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
                        <AppButton
                          label="Forgot password?"
                          size="compact"
                          disabled={busy}
                          onPress={() => changeMode("recover")}
                        />
                      </View>
                    )}
                  </View>
                )}

                {mode === "create" && (
                  <>
                    <View style={{ gap: spacing.sm }}>
                      <AppText variant="label">Security question</AppText>
                      <Tappable
                        label={`Security question: ${selectedPrompt}`}
                        disabled={busy}
                        onPress={() => setQuestionPickerOpen(true)}
                        style={[
                          inputSurface(colors),
                          {
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: spacing.sm,
                          },
                        ]}
                      >
                        <AppText style={{ flex: 1 }}>{selectedPrompt}</AppText>
                        <Icon name="chevron-down" size={16} color={colors.mutedForeground} />
                      </Tappable>
                    </View>
                    <TextField
                      size="large"
                      label="Security answer"
                      value={securityAnswer}
                      onChange={(value) => {
                        setSecurityAnswer(value);
                        setLocalError(null);
                      }}
                      autoCorrect={false}
                      disabled={busy}
                      placeholder="Your answer"
                      description="Used to reset your password if you forget it."
                      onSubmit={() => void submit()}
                    />
                  </>
                )}
              </View>

              <TurnstileWidget
                action={captchaAction}
                resetKey={captchaReset}
                onToken={setCaptchaToken}
              />

              <View style={{ gap: spacing.md }}>
                {feedback}
                <AppButton
                  label={
                    busy
                      ? "Please wait…"
                      : mode === "create"
                        ? "Create account"
                        : mode === "login"
                          ? "Log in"
                          : recoveryQuestion
                            ? "Reset password"
                            : "Continue"
                  }
                  tone="primary"
                  onPress={() => void submit()}
                  disabled={busy || !account.configured}
                />
                {mode === "recover" ? (
                  <>
                    {recoveryQuestion && (
                      <AppButton
                        label="Use a different username"
                        disabled={busy}
                        onPress={() => {
                          setRecoveryQuestion(null);
                          setSecurityAnswer("");
                          setPassword("");
                          setConfirmPassword("");
                          setLocalError(null);
                          clearFeedback();
                          resetCaptcha();
                        }}
                      />
                    )}
                    <AppButton
                      label="Back to log in"
                      disabled={busy}
                      onPress={() => changeMode("login")}
                    />
                  </>
                ) : (
                  <AppButton
                    label="Continue with Google"
                    icon="google"
                    disabled={busy || !account.configured}
                    onPress={() => void account.signInWithGoogle()}
                  />
                )}
                {mode !== "recover" && (
                  <AppText variant="caption" muted style={{ textAlign: "center" }}>
                    Your goals and workout history are saved to your Kine Track account.
                  </AppText>
                )}
                <AppButton
                  label="Privacy policy"
                  tone="link"
                  disabled={busy}
                  onPress={() => router.push("/privacy")}
                />
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <ModalSheet
        open={questionPickerOpen}
        title="Choose a security question"
        description="You'll answer this if you ever need to reset your password."
        onDismiss={() => setQuestionPickerOpen(false)}
      >
        <View style={{ gap: spacing.sm }}>
          {securityQuestions.map((item) => {
            const selected = item.id === questionId;
            return (
              <Tappable
                key={item.id}
                role="radio"
                checked={selected}
                label={item.prompt}
                onPress={() => {
                  setQuestionId(item.id);
                  setQuestionPickerOpen(false);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: spacing.md,
                  paddingVertical: spacing.md,
                  paddingHorizontal: spacing.card - 2,
                  borderRadius: radius.control,
                  borderWidth: selected ? 2 : 1,
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected ? colors.brandSoft : colors.card,
                }}
              >
                <AppText style={{ flex: 1, fontFamily: selected ? fonts.semibold : fonts.medium }}>
                  {item.prompt}
                </AppText>
                {selected && <Icon name="check" size={16} color={colors.primary} />}
              </Tappable>
            );
          })}
        </View>
      </ModalSheet>
    </SafeAreaView>
  );
}
