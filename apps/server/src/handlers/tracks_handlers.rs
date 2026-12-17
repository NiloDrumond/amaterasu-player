use std::str::FromStr;

use crate::{
    auth::AuthUser,
    dto::{
        request::{FilteredPaginationParams, ScrobbleParams},
        response::{PaginatedResponse, TrackResponse},
    },
    error::{AppError, AppResult},
    repositories::{NewTrackPlay, TrackFavoriteRepository, TrackPlayRepository, TrackSortKey},
    services::LibraryService,
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use axum_valid::Garde;
use uuid::Uuid;

pub async fn get_tracks(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(params): Query<FilteredPaginationParams>,
) -> AppResult<Json<PaginatedResponse<TrackResponse>>> {
    let filter = params.decode_filter()?;
    let sort = params
        .sort
        .as_deref()
        .map(TrackSortKey::from_str)
        .transpose()?;
    let service = LibraryService::new(state.db.clone(), auth_user.user.id);
    let (tracks, total) = service
        .get_tracks(
            filter.as_ref(),
            params.limit,
            params.offset,
            sort,
            params.dir,
            params.seed,
        )
        .await?;

    let response = PaginatedResponse {
        data: tracks.into_iter().map(Into::into).collect(),
        total,
        limit: params.limit,
        offset: params.offset,
    };

    Ok(Json(response))
}

pub async fn get_track(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<TrackResponse>> {
    let service = LibraryService::new(state.db.clone(), auth_user.user.id);
    let track = service
        .get_track_by_id(id)
        .await?
        .ok_or(AppError::NotFound)?;

    Ok(Json(track.into()))
}

pub async fn favorite_track(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    TrackFavoriteRepository::favorite(&state.db, auth_user.user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn unfavorite_track(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    TrackFavoriteRepository::unfavorite(&state.db, auth_user.user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn scrobble_track(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<Uuid>,
    Garde(Json(body)): Garde<Json<ScrobbleParams>>,
) -> AppResult<StatusCode> {
    body.check_played_at(chrono::Utc::now())?;
    TrackPlayRepository::record(
        &state.db,
        NewTrackPlay {
            user_id: auth_user.user.id,
            track_id: id,
            context_album_id: body.context_album_id,
            context_playlist_id: body.context_playlist_id,
            client_play_id: body.client_play_id,
            played_at: body.played_at,
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
