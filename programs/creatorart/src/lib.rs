use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    program::invoke,
    system_instruction,
};
use core::{cmp::min, ops::DerefMut};
use sha2::{Digest, Sha256};

pub const USERNAME_MAX_LEN: usize = 32;
pub const TREASURY_BPS: u64 = 2_000; // 20%
pub const BPS_DENOMINATOR: u64 = 10_000;
pub const PRICE_STEP_CHANGE_COUNT: u64 = 100_000;
pub const MIN_PRICE_LAMPORTS: u64 = 10_000_000; // 0.01 SOL
pub const MAX_PRICE_LAMPORTS: u64 = 100_000_000; // 0.10 SOL
pub const TREASURY_SEED: &[u8] = b"treasury";
pub const GLOBAL_STATE_SEED: &[u8] = b"global_state";
pub const INFLUENCER_SEED: &[u8] = b"influencer";
pub const CANVAS_DIMENSION: usize = 64;
pub const CANVAS_LEAF_COUNT: usize = CANVAS_DIMENSION * CANVAS_DIMENSION;
pub const DEFAULT_IMAGE_ROOT: [u8; 32] = [
    0xeb, 0xb2, 0xa8, 0x59, 0xf0, 0x6b, 0xbc, 0xcb,
    0xfc, 0x0d, 0x9d, 0x74, 0x0f, 0x36, 0x43, 0x83,
    0x0b, 0xf0, 0xeb, 0xea, 0x0f, 0x5d, 0x5b, 0xb6,
    0x30, 0xdb, 0x22, 0xf8, 0x67, 0x95, 0x4d, 0x17,
];

declare_id!("Eb5QLWPRfdmB8Aw5Ce3a7EGScDWSscoh4L9PHiTsXiRP");

#[program]
pub mod creatorart {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let global_state = &mut ctx.accounts.global_state;
        global_state.authority = ctx.accounts.authority.key();
        global_state.treasury_vault = ctx.accounts.treasury_vault.key();
        global_state.bump = ctx.bumps.global_state;
        global_state.treasury_bump = ctx.bumps.treasury_vault;
        Ok(())
    }

    pub fn add_influencer(
        ctx: Context<AddInfluencer>,
        username: String,
        image_hash: [u8; 32],
    ) -> Result<()> {
        require!(!username.is_empty(), CreatorError::InvalidUsername);
        require!(username.len() <= USERNAME_MAX_LEN, CreatorError::UsernameTooLong);

        let mut normalized_root = image_hash;
        if normalized_root.iter().all(|byte| *byte == 0) {
            normalized_root = DEFAULT_IMAGE_ROOT;
        }

        let influencer = &mut ctx.accounts.influencer;
        influencer.global_state = ctx.accounts.global_state.key();
        influencer.authority = ctx.accounts.authority.key();
        influencer.username = username;
        influencer.active_wallet = None;
        influencer.pending_escrow = 0;
        influencer.image_root = normalized_root;
        influencer.total_changes = 0;
        influencer.bump = ctx.bumps.influencer;
        Ok(())
    }

    pub fn update_influencer_wallet(
        ctx: Context<UpdateInfluencerWallet>,
        new_wallet: Pubkey,
    ) -> Result<()> {
        let influencer = &mut ctx.accounts.influencer;
        let influencer_info = influencer.to_account_info();

        require_keys_eq!(
            ctx.accounts.destination_wallet.key(),
            new_wallet,
            CreatorError::WalletAccountMismatch
        );

        if let Some(existing) = influencer.active_wallet {
            require_keys_neq!(existing, new_wallet, CreatorError::WalletUnchanged);
        }

        let pending = influencer.pending_escrow;
        if pending > 0 {
            let rent = Rent::get()?;
            let required_rent = rent.minimum_balance(InfluencerState::space());
            let current_balance = influencer_info.lamports();
            require!(
                current_balance >= required_rent + pending,
                CreatorError::InsufficientEscrowBalance
            );

            transfer_lamports(
                &influencer_info,
                &ctx.accounts.destination_wallet.to_account_info(),
                pending,
            )?;
            influencer.pending_escrow = 0;
        }

        influencer.active_wallet = Some(new_wallet);
        Ok(())
    }

    pub fn submit_pixels(
        ctx: Context<SubmitPixels>,
        pixel_count: u32,
        expected_total_price: u64,
        new_image_hash: [u8; 32],
        updates: Vec<MerkleUpdate>,
    ) -> Result<()> {
        require!(pixel_count > 0, CreatorError::NoPixelUpdates);
        require_eq!(updates.len(), pixel_count as usize, CreatorError::PixelCountMismatch);

        let influencer = &mut ctx.accounts.influencer;
        let expected = compute_total_price(influencer.total_changes, pixel_count)?;
        require_eq!(expected, expected_total_price, CreatorError::InvalidPriceQuote);

        let mut current_root = influencer.image_root;
        for update in updates.iter() {
            let old_leaf_hash = hash_leaf(&update.old_leaf);
            let computed_root = reconstruct_root(&old_leaf_hash, update.leaf_index, &update.proof);
            require!(
                computed_root == current_root,
                CreatorError::MerkleVerificationFailed
            );

            let new_leaf_hash = hash_leaf(&update.new_leaf);
            current_root = reconstruct_root(&new_leaf_hash, update.leaf_index, &update.proof);
        }
        require!(
            current_root == new_image_hash,
            CreatorError::MerkleVerificationFailed
        );

        let treasury_cut = expected_total_price
            .checked_mul(TREASURY_BPS)
            .ok_or(CreatorError::NumericalOverflow)?
            .checked_div(BPS_DENOMINATOR)
            .ok_or(CreatorError::NumericalOverflow)?;
        let influencer_cut = expected_total_price
            .checked_sub(treasury_cut)
            .ok_or(CreatorError::NumericalOverflow)?;

        invoke(
            &system_instruction::transfer(
                &ctx.accounts.payer.key(),
                &ctx.accounts.treasury_vault.key(),
                treasury_cut,
            ),
            &[
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.treasury_vault.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
        )?;

        if let Some(wallet) = influencer.active_wallet {
            require_keys_eq!(wallet, ctx.accounts.influencer_wallet.key(), CreatorError::WalletAccountMismatch);
            invoke(
                &system_instruction::transfer(
                    &ctx.accounts.payer.key(),
                    &wallet,
                    influencer_cut,
                ),
                &[
                    ctx.accounts.payer.to_account_info(),
                    ctx.accounts.influencer_wallet.to_account_info(),
                    ctx.accounts.system_program.to_account_info(),
                ],
            )?;
        } else {
            require_keys_eq!(
                ctx.accounts.influencer_wallet.key(),
                influencer.key(),
                CreatorError::EscrowAccountMismatch
            );
            invoke(
                &system_instruction::transfer(
                    &ctx.accounts.payer.key(),
                    &influencer.key(),
                    influencer_cut,
                ),
                &[
                    ctx.accounts.payer.to_account_info(),
                    influencer.to_account_info(),
                    ctx.accounts.system_program.to_account_info(),
                ],
            )?;
            influencer.pending_escrow = influencer
                .pending_escrow
                .checked_add(influencer_cut)
                .ok_or(CreatorError::NumericalOverflow)?;
        }

        influencer.total_changes = influencer
            .total_changes
            .checked_add(pixel_count as u64)
            .ok_or(CreatorError::NumericalOverflow)?;
        influencer.image_root = new_image_hash;
        Ok(())
    }

    pub fn withdraw_treasury(ctx: Context<WithdrawTreasury>, amount: u64) -> Result<()> {
        require!(amount > 0, CreatorError::InvalidWithdrawalAmount);
        let vault_info = ctx.accounts.treasury_vault.to_account_info();
        require!(
            vault_info.lamports() >= amount,
            CreatorError::InsufficientTreasuryBalance
        );

        transfer_lamports(
            &vault_info,
            &ctx.accounts.recipient.to_account_info(),
            amount,
        )?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        seeds = [GLOBAL_STATE_SEED],
        bump,
        payer = authority,
        space = GlobalState::space(),
    )]
    pub global_state: Account<'info, GlobalState>,
    #[account(
        init,
        seeds = [TREASURY_SEED, global_state.key().as_ref()],
        bump,
        payer = authority,
        space = TreasuryVault::space(),
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(username: String)]
pub struct AddInfluencer<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        seeds = [GLOBAL_STATE_SEED],
        bump = global_state.bump,
        has_one = authority,
    )]
    pub global_state: Account<'info, GlobalState>,
    #[account(
        init,
        seeds = [INFLUENCER_SEED, global_state.key().as_ref(), username.as_bytes()],
        bump,
        payer = authority,
        space = InfluencerState::space(),
    )]
    pub influencer: Account<'info, InfluencerState>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateInfluencerWallet<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        seeds = [GLOBAL_STATE_SEED],
        bump = global_state.bump,
        has_one = authority,
    )]
    pub global_state: Account<'info, GlobalState>,
    #[account(
        mut,
        seeds = [INFLUENCER_SEED, global_state.key().as_ref(), influencer.username.as_bytes()],
        bump = influencer.bump,
    )]
    pub influencer: Account<'info, InfluencerState>,
    #[account(mut)]
    pub destination_wallet: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SubmitPixels<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        seeds = [GLOBAL_STATE_SEED],
        bump = global_state.bump,
    )]
    pub global_state: Account<'info, GlobalState>,
    #[account(
        mut,
        seeds = [INFLUENCER_SEED, global_state.key().as_ref(), influencer.username.as_bytes()],
        bump = influencer.bump,
    )]
    pub influencer: Account<'info, InfluencerState>,
    #[account(
        mut,
        seeds = [TREASURY_SEED, global_state.key().as_ref()],
        bump = global_state.treasury_bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,
    /// CHECK: validated against influencer.active_wallet in handler
    #[account(mut)]
    pub influencer_wallet: AccountInfo<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawTreasury<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        seeds = [GLOBAL_STATE_SEED],
        bump = global_state.bump,
        has_one = authority,
    )]
    pub global_state: Account<'info, GlobalState>,
    #[account(
        mut,
        seeds = [TREASURY_SEED, global_state.key().as_ref()],
        bump = global_state.treasury_bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,
    #[account(mut)]
    pub recipient: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[account]
pub struct GlobalState {
    pub authority: Pubkey,
    pub treasury_vault: Pubkey,
    pub bump: u8,
    pub treasury_bump: u8,
}

impl GlobalState {
    pub fn space() -> usize {
        8 + 32 + 32 + 1 + 1
    }
}

#[account]
pub struct TreasuryVault {}

impl TreasuryVault {
    pub fn space() -> usize {
        8
    }
}

#[account]
pub struct InfluencerState {
    pub global_state: Pubkey,
    pub authority: Pubkey,
    pub username: String,
    pub active_wallet: Option<Pubkey>,
    pub pending_escrow: u64,
    pub image_root: [u8; 32],
    pub total_changes: u64,
    pub bump: u8,
}

impl InfluencerState {
    pub fn space() -> usize {
        8 + 32 + 32 + (4 + USERNAME_MAX_LEN) + (1 + 32) + 8 + 32 + 8 + 1
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PixelLeaf {
    pub x: u32,
    pub y: u32,
    pub color: [u8; 4],
    pub change_count: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct MerkleUpdate {
    pub leaf_index: u64,
    pub old_leaf: PixelLeaf,
    pub new_leaf: PixelLeaf,
    pub proof: Vec<[u8; 32]>,
}

#[error_code]
pub enum CreatorError {
    #[msg("Instruction missing required bump seed")] 
    MissingBump,
    #[msg("Username cannot be empty")] 
    InvalidUsername,
    #[msg("Username exceeds maximum length")] 
    UsernameTooLong,
    #[msg("The influencer wallet remains unchanged")] 
    WalletUnchanged,
    #[msg("Escrow account has insufficient balance for release")] 
    InsufficientEscrowBalance,
    #[msg("At least one pixel update is required")] 
    NoPixelUpdates,
    #[msg("Provided pixel updates count mismatch")] 
    PixelCountMismatch,
    #[msg("Submitted price does not match expected pricing")] 
    InvalidPriceQuote,
    #[msg("Merkle proof verification failed")] 
    MerkleVerificationFailed,
    #[msg("Arithmetic overflow encountered")] 
    NumericalOverflow,
    #[msg("Incorrect wallet account provided")] 
    WalletAccountMismatch,
    #[msg("Influencer escrow account mismatch")] 
    EscrowAccountMismatch,
    #[msg("Invalid withdrawal amount")] 
    InvalidWithdrawalAmount,
    #[msg("Treasury has insufficient balance")] 
    InsufficientTreasuryBalance,
    #[msg("Lamport transfer failed")] 
    LamportTransferFailed,
}

fn compute_total_price(start_change: u64, pixel_count: u32) -> Result<u64> {
    let mut total: u64 = 0;
    for offset in 0..pixel_count as u64 {
        let price = price_per_change(start_change.checked_add(offset).ok_or(CreatorError::NumericalOverflow)?)?;
        total = total.checked_add(price).ok_or(CreatorError::NumericalOverflow)?;
    }
    Ok(total)
}

fn price_per_change(change_index: u64) -> Result<u64> {
    let tier = min(change_index / PRICE_STEP_CHANGE_COUNT, 9);
    let base = MIN_PRICE_LAMPORTS;
    let price = base
        .checked_mul(1 + tier)
        .ok_or(CreatorError::NumericalOverflow)?;
    Ok(min(price, MAX_PRICE_LAMPORTS))
}

fn hash_leaf(leaf: &PixelLeaf) -> [u8; 32] {
    let x_bytes = leaf.x.to_le_bytes();
    let y_bytes = leaf.y.to_le_bytes();
    let change_bytes = leaf.change_count.to_le_bytes();
    let mut hasher = Sha256::new();
    hasher.update(&x_bytes);
    hasher.update(&y_bytes);
    hasher.update(&change_bytes);
    hasher.update(&leaf.color);
    hasher.finalize().into()
}

fn hash_nodes(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(left);
    hasher.update(right);
    hasher.finalize().into()
}

fn reconstruct_root(leaf_hash: &[u8; 32], index: u64, proof: &[[u8; 32]]) -> [u8; 32] {
    let mut hash = *leaf_hash;
    let mut idx = index;
    for sibling in proof.iter() {
        if idx & 1 == 0 {
            hash = hash_nodes(&hash, sibling);
        } else {
            hash = hash_nodes(sibling, &hash);
        }
        idx >>= 1;
    }
    hash
}

fn transfer_lamports(from: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }

    {
        let mut from_lamports = from.try_borrow_mut_lamports()?;
        let lamports_ref: &mut u64 = from_lamports.deref_mut();
        let updated = lamports_ref
            .checked_sub(amount)
            .ok_or(CreatorError::LamportTransferFailed)?;
        *lamports_ref = updated;
    }

    {
        let mut to_lamports = to.try_borrow_mut_lamports()?;
        let lamports_ref: &mut u64 = to_lamports.deref_mut();
        let updated = lamports_ref
            .checked_add(amount)
            .ok_or(CreatorError::LamportTransferFailed)?;
        *lamports_ref = updated;
    }

    Ok(())
}
