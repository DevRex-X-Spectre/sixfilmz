# Task: Refactor Existing Cloudflare R2 Integration for Vercel Deployment

The dynamic content management system has already been implemented in this codebase. This task is a continuation of the existing implementation, not a new implementation or redesign.

## 1. Vercel Compatibility

The entire application, including the frontend and backend, will be deployed on Vercel. Cloudflare R2 will be used exclusively for media and JSON metadata storage.

- Inspect the existing implementation before making changes.
- Replace native Cloudflare R2 bindings with the S3-compatible API using AWS SDK v3.
- Remove dependencies on Wrangler, Cloudflare Pages, and Cloudflare-specific runtime bindings where no longer required.
- Create a centralized, reusable, server-only R2 storage client.
- Ensure both existing R2 buckets are accessible through the S3-compatible API.

## 2. Direct Browser-to-R2 Uploads

This is the most critical requirement.

Images and videos may exceed 100 MB, 200 MB, or more. Under no circumstances should the actual media payload pass through the Vercel backend.

Implement or verify the following workflow:

- The authenticated admin requests a short-lived presigned upload URL from the backend.
- The browser uploads the actual media file directly to Cloudflare R2.
- Use multipart uploads for large files, with upload progress, retries, cancellation, and interrupted-upload recovery.
- The backend verifies successful upload completion before saving the associated JSON metadata.
- Apply the same direct upload approach to photographs, videos, thumbnails, and cover images.

Vercel should only handle authentication, upload authorization, metadata, validation, and storage-management requests.

Do not proxy media uploads through Vercel or send media files through API routes, server actions, or Base64 payloads.

## 3. Storage and Metadata

Maintain the existing two-bucket architecture:

- Media bucket: photographs, videos, thumbnails, and cover images.
- Private metadata bucket: JSON content metadata and backups.

Preserve all existing metadata structures, content placement controls, categories, display ordering, publication states, and content management functionality.

Ensure metadata updates remain protected against concurrent writes and accidental data loss.

## 4. Environment Variables

Replace the Cloudflare-specific configuration with Vercel-compatible environment variables.

```env
ADMIN_PASSWORD=
SESSION_SECRET=

R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=

R2_MEDIA_BUCKET_NAME=
R2_METADATA_BUCKET_NAME=
R2_PUBLIC_BASE_URL=
```

Update the environment variable example file and relevant setup documentation.

Keep all privileged credentials strictly server-side.

Provide the exact Cloudflare R2 CORS policy required for direct browser uploads from the deployed Vercel origin, including exposed ETag headers for multipart uploads.

## 5. Media Delivery

Ensure public photographs and videos are delivered directly from the configured R2 media endpoint without proxying their contents through Vercel.

Preserve video playback, seeking, responsive rendering, aspect ratios, and existing layout behaviour.

The application will initially use a Vercel-provided domain. Do not assume ownership of a custom domain. Clearly document any limitations of the media delivery configuration.

## 6. Preserve Existing Functionality

Do not redesign, rebuild, or unnecessarily refactor the application.

Preserve:
- Existing public-facing website design.
- Existing admin dashboard.
- Dynamic content management.
- Content placement and destination controls.
- Responsive grids and media rendering.
- Authentication.
- Uploading, editing, publishing, unpublishing, and deleting content.
- JSON metadata and backup functionality.

Do not introduce databases, engagement features, likes, or additional paid services.

## 7. Final Verification

Inspect the completed implementation and ensure:

- The application builds successfully for Vercel.
- No actual media upload passes through Vercel.
- Both R2 buckets are accessible.
- All existing admin functionality remains operational.
- Large media uploads are supported.
- No privileged credentials are exposed to the browser.
- Existing content and visual design remain intact.

At completion, provide a concise summary of the changes, required environment variables, CORS configuration, and any remaining deployment requirements.

Implement the changes directly in the existing codebase rather than merely providing recommendations.