import React, { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { avatarUri, profile, readableError, type User } from '../services/api';
import { imagePicker, type PickedImage } from '../services/imagePicker';
import { color, radius, space, type } from '../theme/theme';
import { Avatar } from '../components/Avatar';
import { CropSheet } from '../components/CropSheet';
import { Icon } from '../components/Icon';
import { Press } from '../components/Press';
import { Button, Field, SheetHeader } from '../components/Primitives';

/**
 * Edit profile: the picture and the display name.
 *
 * The picture is chosen from the gallery, cropped in the crop sheet and only
 * uploaded when "Save changes" is pressed — the same moment the name is sent,
 * so a cancelled edit leaves the account exactly as it was. The username is
 * shown but not editable: it is the login handle, and changing it would
 * silently change what the listener types to sign in.
 */
export function EditProfileScreen({
  user,
  onUserChanged,
  onClose,
}: {
  user: User | null;
  onUserChanged: (user: User) => void;
  onClose: () => void;
}): React.JSX.Element {
  const username = user?.username ?? '';
  const savedName = user?.displayName ?? '';
  const savedAvatar = avatarUri(user);

  const [name, setName] = useState(savedName);
  const [pendingAvatar, setPendingAvatar] = useState<string | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [cropPhoto, setCropPhoto] = useState<PickedImage | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewAvatar = pendingAvatar ?? (removeAvatar ? undefined : savedAvatar);
  const nextName = name.replace(/\s+/g, ' ').trim();
  const nameDirty = nextName !== savedName;
  const avatarDirty = pendingAvatar !== null || removeAvatar;
  const dirty = nameDirty || avatarDirty;

  const choosePhoto = useCallback(async () => {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const picked = await imagePicker.pick();
      if (picked) setCropPhoto(picked);
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setPicking(false);
    }
  }, [picking]);

  const onCropped = useCallback((dataUrl: string) => {
    setPendingAvatar(dataUrl);
    setRemoveAvatar(false);
    setCropPhoto(null);
  }, []);

  const removePhoto = useCallback(() => {
    setPendingAvatar(null);
    setRemoveAvatar(true);
  }, []);

  const save = useCallback(async () => {
    if (saving || !user || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      let next: User = user;
      if (nameDirty) {
        const res = await profile.saveName(nextName);
        if (!res.ok || !res.data?.user) throw new Error(res.error ?? 'Could not save your name.');
        next = { ...next, ...res.data.user };
        onUserChanged(next);
      }
      if (pendingAvatar) {
        const res = await profile.saveAvatar(pendingAvatar);
        if (!res.ok || !res.data?.user) throw new Error(res.error ?? 'Could not save your picture.');
        next = { ...next, ...res.data.user };
        onUserChanged(next);
      } else if (removeAvatar) {
        const res = await profile.removeAvatar();
        if (!res.ok || !res.data?.user) throw new Error(res.error ?? 'Could not remove your picture.');
        next = { ...next, ...res.data.user };
        onUserChanged(next);
      }
      onClose();
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setSaving(false);
    }
  }, [dirty, nameDirty, nextName, onClose, onUserChanged, pendingAvatar, removeAvatar, saving, user]);

  return (
    <View style={styles.screen}>
      <SheetHeader title="EDIT PROFILE" onClose={onClose} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.photoBlock}>
            <Avatar
              uri={previewAvatar}
              name={nextName || username}
              size={112}
              style={styles.photoRing}
            />
            <View style={styles.photoActions}>
              <Button
                label={picking ? 'Opening gallery…' : previewAvatar ? 'Change photo' : 'Add a photo'}
                icon="camera"
                tone="quiet"
                busy={picking}
                onPress={() => void choosePhoto()}
              />
              {previewAvatar ? (
                <Press
                  onPress={removePhoto}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo">
                  <Text style={styles.removeLink}>Remove photo</Text>
                </Press>
              ) : null}
            </View>
          </View>

          <Field
            label="DISPLAY NAME"
            value={name}
            onChangeText={setName}
            placeholder={username}
            maxLength={40}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            hint="Shown on your profile. Leave empty to use your username."
            onSubmitEditing={() => void save()}
          />

          <View style={styles.usernameRow}>
            <Icon name="user-round" size={14} tint={color.inkDim} />
            <Text style={styles.usernameNote}>
              {`You sign in as @${username}. The username itself stays the same.`}
            </Text>
          </View>

          {error ? (
            <View style={styles.error}>
              <Icon name="x" size={14} tint={color.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Button
            label={saving ? 'Saving…' : 'Save changes'}
            tone="solid"
            full
            busy={saving}
            disabled={!dirty}
            onPress={() => void save()}
          />
        </View>
      </KeyboardAvoidingView>

      <CropSheet
        visible={cropPhoto !== null}
        photo={cropPhoto}
        onCancel={() => setCropPhoto(null)}
        onCropped={onCropped}
        onClosed={() => setCropPhoto(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xl,
    gap: space.xl,
  },
  photoBlock: { alignItems: 'center', gap: space.md },
  photoRing: { borderWidth: 1, borderColor: color.lineStrong },
  photoActions: { alignItems: 'center', gap: space.sm },
  removeLink: { ...type.small, color: color.inkMuted, paddingVertical: space.xs },
  usernameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  usernameNote: { ...type.small, color: color.inkDim, flex: 1 },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.dangerWash,
  },
  errorText: { ...type.small, color: color.danger, flex: 1 },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
  },
});
