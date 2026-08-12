export const durableFiles = {
  persist: async (uri: string) => uri,
  delete: async (_uri: string) => false,
};
