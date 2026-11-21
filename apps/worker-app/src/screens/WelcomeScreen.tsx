import type { WorkerCredentialsDto, WorkerHomeDto } from '@ota/schemas';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ApiError, type WorkerApi } from '../lib/api';
import { copy } from '../lib/copy';
import { documentLine, signInStatus } from '../lib/credentials';
import { categoryLabel } from '../lib/format';
import { Button, Card, Notice, colors, space, type } from '../ui';

/**
 * W-Login's last step, shown once after a code is accepted: who signed in,
 * where their documents leave them with dispatch, and a way out if the phone
 * signed in the wrong worker. A resumed session goes straight to W-Home.
 * With no answer for the documents, the step still lets the worker continue.
 */
export function WelcomeScreen({
  api,
  token,
  home,
  now,
  onContinue,
  onOpenCredentials,
  onNotMe,
  onSignedOut,
}: {
  api: WorkerApi;
  token: string;
  home: WorkerHomeDto;
  now: number;
  onContinue: () => void;
  onOpenCredentials: () => void;
  onNotMe: () => void;
  onSignedOut: () => void;
}) {
  const [credentials, setCredentials] = useState<WorkerCredentialsDto | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    api.credentials(token).then(
      (data) => {
        if (live) setCredentials(data);
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof ApiError && error.status === 401) onSignedOut();
        else setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [api, token, onSignedOut]);

  const { worker } = home;
  const status = credentials ? signInStatus(credentials, worker, now) : null;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text accessibilityRole="header" style={type.title}>
        {copy.home.hello(worker.firstName)}
      </Text>
      <Text style={type.small}>
        {copy.welcome.who(categoryLabel(worker.category), worker.provinces[0] ?? null)}
      </Text>

      {status && credentials ? (
        <Card>
          <Notice tone={status.tone}>
            <Text style={styles.strong}>{status.title}</Text>
            {'\n'}
            {status.text}
          </Notice>
          <View style={styles.lines}>
            {credentials.slots.map((slot) => (
              <Text key={slot.kind} style={type.small}>
                {documentLine(slot, now, credentials.windowDays)}
              </Text>
            ))}
          </View>
          <Text style={[type.small, styles.strong]}>{status.dispatch}</Text>
        </Card>
      ) : failed ? (
        <Notice tone="warning">{copy.welcome.unread}</Notice>
      ) : (
        <ActivityIndicator />
      )}

      <Button label={copy.welcome.continue} onPress={onContinue} />
      <Button
        label={copy.credentials.open}
        variant="secondary"
        onPress={onOpenCredentials}
      />
      <Button label={copy.welcome.notMe} variant="quiet" onPress={onNotMe} />

      <Text style={type.caption}>{copy.login.session}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.md, backgroundColor: colors.page, flexGrow: 1 },
  strong: { fontWeight: '700' },
  lines: { gap: space.xs },
});
