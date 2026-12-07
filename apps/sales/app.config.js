/**
 * Adds what Expo needs at build time (PRD §12.8: the Qrono Sales Android app):
 *
 *  - The Expo project ID and update address. The build workflows look the project up (or
 *    create it, the first time) on expo.dev and pass its ID in EAS_PROJECT_ID.
 *  - The runtime version: a fingerprint of the native code, so an over-the-air update only
 *    reaches installed apps with the same native code.
 */
module.exports = ({ config }) => {
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  return {
    ...config,
    runtimeVersion: { policy: "fingerprint" },
    ...(projectId
      ? {
          extra: { ...config.extra, eas: { projectId } },
          updates: { url: `https://u.expo.dev/${projectId}` },
        }
      : {}),
  };
};
