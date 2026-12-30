use axum::{extract::State, Json};
use axum_valid::Garde;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    card::{assemble_listing, ResolvedEntry},
    dto::{
        request::{CardListingParams, SelectionEntry, SelectionKind},
        response::CardListingResponse,
    },
    error::{AppError, AppResult},
    repositories::{
        AlbumCollectionRepository, AlbumRepository, ArtistRepository, PlaylistRepository,
        ServerIdentityRepository, TrackFavoriteRepository, TrackRepository,
    },
    state::AppState,
};

/// `POST /api/card-listing`: the Card Listing for the calling Account's Card
/// Selection. Entries that are gone or another Account's are reported in
/// `missingEntries`, not as errors.
pub async fn card_listing(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Garde(Json(params)): Garde<Json<CardListingParams>>,
) -> AppResult<Json<CardListingResponse>> {
    let (profile, model) = params.resolve()?;
    let user_id = auth_user.user.id;

    let mut entries = Vec::with_capacity(params.selection.len());
    for entry in &params.selection {
        entries.push(resolve_entry(&state, user_id, *entry).await?);
    }

    let mut ids: Vec<Uuid> = entries
        .iter()
        .flat_map(|e| match e {
            ResolvedEntry::Missing(_) => &[][..],
            ResolvedEntry::Tracks(ids) => ids,
            ResolvedEntry::Playlist { track_ids, .. } => track_ids,
        })
        .copied()
        .collect();
    ids.sort_unstable();
    ids.dedup();

    let tracks = TrackRepository::find_by_ids(&state.db, &ids)
        .await?
        .into_iter()
        .map(|t| (t.id, t))
        .collect();
    let contexts = TrackRepository::find_tag_contexts(&state.db, &ids, user_id).await?;
    let identity = ServerIdentityRepository::get(&state.db).await?;

    Ok(Json(assemble_listing(
        identity.instance_id,
        profile,
        model,
        &entries,
        &tracks,
        &contexts,
    )))
}

async fn resolve_entry(
    state: &AppState,
    user_id: Uuid,
    entry: SelectionEntry,
) -> AppResult<ResolvedEntry> {
    let db = &state.db;
    let id = match (entry.kind, entry.id) {
        (SelectionKind::Favorites, _) => {
            return Ok(ResolvedEntry::Tracks(
                TrackFavoriteRepository::list_track_ids(db, user_id).await?,
            ))
        }
        (_, Some(id)) => id,
        (kind, None) => {
            return Err(AppError::BadRequest(format!(
                "selection entry of kind {kind:?} needs an id"
            )))
        }
    };
    let missing = Ok(ResolvedEntry::Missing(entry));

    match entry.kind {
        SelectionKind::Favorites => unreachable!("handled above"),
        SelectionKind::Collection => {
            let Some(collection) =
                AlbumCollectionRepository::find_by_id_and_user(db, id, user_id).await?
            else {
                return missing;
            };
            let ids =
                TrackRepository::find_ids_by_album_filter(db, &collection.filter_definition.0)
                    .await?;
            Ok(ResolvedEntry::Tracks(ids))
        }
        SelectionKind::Playlist => {
            let Some(stats) = PlaylistRepository::find_by_id_and_user(db, id, user_id).await?
            else {
                return missing;
            };
            let playlist = stats.playlist;
            let rows = match &playlist.filter_definition {
                Some(filter) if playlist.playlist_type == "dynamic" => {
                    PlaylistRepository::list_dynamic_tracks(db, playlist.id, filter, user_id)
                        .await?
                }
                _ => PlaylistRepository::list_tracks(db, playlist.id, user_id).await?,
            };
            Ok(ResolvedEntry::Playlist {
                id: playlist.id,
                name: playlist.name,
                track_ids: rows.into_iter().map(|r| r.track_id).collect(),
            })
        }
        SelectionKind::Album => {
            if AlbumRepository::find_by_ids(db, &[id]).await?.is_empty() {
                return missing;
            }
            let tracks = TrackRepository::find_by_album_id(db, id).await?;
            Ok(ResolvedEntry::Tracks(
                tracks.into_iter().map(|t| t.id).collect(),
            ))
        }
        SelectionKind::Artist => {
            if ArtistRepository::find_by_id(db, id).await?.is_none() {
                return missing;
            }
            Ok(ResolvedEntry::Tracks(
                TrackRepository::find_ids_by_artist_or_album_artist(db, id).await?,
            ))
        }
    }
}
