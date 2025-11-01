import { create } from "zustand";

export type WalletState = {
  address: string | null;
  connected: boolean;
  setWallet: (address: string | null, connected: boolean) => void;
};

export const useWalletStore = create<WalletState>((
  set: (
    partial: Partial<WalletState> | ((state: WalletState) => Partial<WalletState>),
    replace?: false | undefined,
  ) => void,
) => ({
  address: null,
  connected: false,
  setWallet: (address: string | null, connected: boolean) => {
    set({ address, connected });
  },
}));
