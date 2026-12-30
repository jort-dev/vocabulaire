// Runs at every start, so everything here has to be repeatable
export const schema = `
create table if not exists users (
	id text primary key,
	username text not null,
	password_hash text, -- null: can't log in until the admin sets a password
	avatar_url text,
	is_primary boolean not null default false,
	prompt_template text, -- null: the default
	tts_language text, -- null: the default
	custom_lists text[] not null default '{}',
	all_list_name text not null default 'All',
	version bigint not null default 1 -- goes up at every change, so open pages know when to refresh
);
create unique index if not exists users_username on users (lower(username));
create unique index if not exists users_one_primary on users (is_primary) where is_primary;

create table if not exists words (
	id text primary key,
	user_id text not null references users on delete cascade,
	word text not null,
	translation text,
	example_sentences text[] not null default '{}',
	image_url text,
	lists text[] not null default '{}',
	created_at bigint not null, -- ms, also the order: newest first
	updated_at bigint
);
create index if not exists words_user on words (user_id, created_at desc);

create table if not exists images (
	name text primary key,
	mime text not null,
	data bytea not null,
	created_at timestamptz not null default now()
);

create table if not exists sessions (
	token_hash bytea primary key,
	user_id text references users on delete cascade, -- null: the admin
	expires_at timestamptz not null
);

create table if not exists settings (
	key text primary key, -- admin_password_hash, prompt_template, tts_language
	value text not null
);
`;
