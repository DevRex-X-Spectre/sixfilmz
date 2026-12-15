Task: Implement Dynamic Content Management with Cloudflare R2

You are working on an existing creative portfolio website for a professional photographer, videographer, cinematographer, video editor, and motion designer.

The website has already been designed and implemented. Your task is to extend the existing codebase by replacing hardcoded portfolio content with a dynamic content management system powered by Cloudflare R2 and JSON metadata.

1. Preserve the Existing Website

- Do not redesign the website.
- Do not change the existing visual identity, typography, colors, spacing, animations, layouts, or overall user experience.
- Do not unnecessarily modify existing components.
- Preserve the current responsive design and visual structure.
- Refactor existing content sections to consume dynamic data instead of hardcoded content.

2. Cloudflare R2 Storage

Use Cloudflare R2 as the primary storage for photographs, videos, thumbnails, and other uploaded media.

Use JSON metadata stored in R2 to manage portfolio content. Do not introduce PostgreSQL, MongoDB, Supabase Database, or any traditional database.

Organize uploaded assets using a predictable storage structure, separating videos, photographs, thumbnails, and metadata.

Implement secure server-side R2 operations. Never expose storage credentials or privileged API secrets in client-side code.

For large video uploads, implement direct browser-to-R2 uploads using presigned URLs and multipart uploads where appropriate. Do not route large video files through the application server.

3. Dynamic Content Management

Refactor all existing components that display portfolio content so they can consume dynamic data.

The system must support:

- Adding new photographs and videos.
- Editing project titles and descriptions.
- Updating thumbnails and cover images.
- Managing categories and tags.
- Publishing and unpublishing projects.
- Deleting existing content.
- Retrieving and displaying content dynamically.

Maintain the existing component designs. Components should receive their content through reusable data structures rather than relying on hardcoded content.

4. Admin Dashboard

Implement a secure admin dashboard that allows the creator to manage the website's content independently.

The dashboard must provide clear content-placement controls.

Every upload must have a designated destination, such as:

- Landing Page
- Gallery Page
- Photography Section
- Videography Section
- Cinematography Section
- Motion Design Section

Use the actual pages and sections available in the existing codebase. Do not create unnecessary sections or assume that every listed destination exists.

The creator must know exactly where each uploaded item will appear on the public website.

Allow the creator to select the appropriate destination when uploading or editing a project.

5. Dynamic Layout and Media Rendering

This is an important requirement.

Uploaded content must fit naturally into the existing website layouts and grids.

- Preserve the existing grid structures and layout behaviour.
- Support different image aspect ratios and video dimensions.
- Use appropriate object-fit and responsive rendering behaviour.
- Ensure portrait, landscape, square, and wide-format media display correctly.
- Automatically populate the appropriate grid positions based on the existing layout.
- Avoid broken grids, unexpected spacing, image distortion, and overflowing content.
- Respect any existing featured-content, hero, or gallery positioning rules.

Content placement must be controlled through metadata rather than manually editing the frontend every time new content is uploaded.

6. Metadata Structure

Create a consistent JSON structure for every portfolio project.

Each item should support:

- Unique ID
- Title
- Description
- Category
- Media type
- Media storage key or URL
- Thumbnail or cover image
- Destination page
- Destination section
- Display order or position
- Aspect ratio or media dimensions
- Publication status
- Upload timestamp

Ensure the structure is extensible without introducing unnecessary complexity.

7. Implementation Requirements

- Inspect the existing codebase before making changes.
- Identify every component and page currently using hardcoded portfolio content.
- Reuse existing components wherever possible.
- Centralize content retrieval and management.
- Implement secure authentication for the admin dashboard.
- Ensure metadata updates and media operations are handled safely.
- Implement backup protection for JSON metadata updates.
- Handle upload failures, deletion failures, missing media, and empty content states gracefully.
- Keep the implementation maintainable and consistent with the existing project architecture.

8. Scope Restrictions

Do not implement a like system, comments, analytics dashboard, or other engagement features at this stage.

Do not introduce additional databases or paid third-party services.

Do not rebuild the website from scratch.

Expected Outcome

An existing portfolio that looks and behaves exactly as it currently does, but whose content is fully dynamic and manageable through a private admin dashboard.

The creator should be able to upload a photograph or video, specify exactly where it should appear, provide its metadata, and publish it without requiring code changes or developer intervention.

Prioritize preserving the existing design, reusable components, reliable R2 integration, and precise content positioning.
