# Проверка ограничения публичных колонок после миграции

Документ предназначен только для отдельного тестового Supabase-проекта. Не запускать до применения миграции в production и не использовать production-проект для экспериментов.

## Подготовка

1. Развернуть одноразовый тестовый Supabase-проект.
2. Применить миграции и код из draft PR #12.
3. Создать тестовые аккаунты: обычный пользователь, модератор, второй пользователь.
4. Создать тестовое объявление и отзыв с флагом модерации, используя только фиктивные данные.

## Проверка SQL grants

Запустить в SQL Editor тестового проекта:

```sql
-- Обычные роли должны видеть публичные поля объявлений и отзывов.
select
  has_column_privilege('anon', 'public.listings', 'title', 'SELECT') as anon_listing_title,
  has_column_privilege('anon', 'public.reviews', 'comment', 'SELECT') as anon_review_comment,
  has_column_privilege('authenticated', 'public.listings', 'title', 'SELECT') as user_listing_title,
  has_column_privilege('authenticated', 'public.reviews', 'comment', 'SELECT') as user_review_comment;

-- Все значения ниже должны быть false.
select
  has_column_privilege('anon', 'public.listings', 'moderation_flags', 'SELECT') as anon_moderation_flags,
  has_column_privilege('authenticated', 'public.listings', 'moderation_flags', 'SELECT') as user_moderation_flags,
  has_column_privilege('anon', 'public.reviews', 'conversation_id', 'SELECT') as anon_conversation_id,
  has_column_privilege('authenticated', 'public.reviews', 'conversation_id', 'SELECT') as user_conversation_id,
  has_column_privilege('anon', 'public.reviews', 'deal_status_reason', 'SELECT') as anon_deal_reason,
  has_column_privilege('authenticated', 'public.reviews', 'deal_status_reason', 'SELECT') as user_deal_reason,
  has_column_privilege('anon', 'public.reviews', 'photo_paths', 'SELECT') as anon_photo_paths,
  has_column_privilege('authenticated', 'public.reviews', 'photo_paths', 'SELECT') as user_photo_paths;

-- anon не должен иметь EXECUTE; authenticated должен иметь EXECUTE.
select
  has_function_privilege('anon', 'public.get_listing_moderation_details(uuid[])', 'EXECUTE') as anon_listing_rpc,
  has_function_privilege('authenticated', 'public.get_listing_moderation_details(uuid[])', 'EXECUTE') as user_listing_rpc,
  has_function_privilege('anon', 'public.get_review_moderation_details(uuid[])', 'EXECUTE') as anon_review_rpc,
  has_function_privilege('authenticated', 'public.get_review_moderation_details(uuid[])', 'EXECUTE') as user_review_rpc,
  has_function_privilege('anon', 'public.has_review_for_conversation(uuid)', 'EXECUTE') as anon_review_check,
  has_function_privilege('authenticated', 'public.has_review_for_conversation(uuid)', 'EXECUTE') as user_review_check;
```

Ожидаемый результат: публичные поля доступны обеим ролям; внутренние колонки недоступны обеим; новые RPC недоступны anon и доступны authenticated. Само право EXECUTE у authenticated не даёт доступа к модераторским данным: функции должны отклонять обычного пользователя по проверке модератора.

## Проверки через реальный API и JWT

- Anon: чтение публичных объявлений и отзывов проходит; выбор moderation-полей, conversation_id, deal_status_reason и photo_paths возвращает ошибку разрешений.
- Обычный authenticated: публичные списки, собственные объявления, редактирование, поднятие объявления и публикация отзыва работают; ручной вызов обоих moderation RPC отклоняется.
- Модератор: оба moderation RPC возвращают только допустимые записи; review details возвращает только отзывы с pending risk flag.
- Проверка отзыва: пользователь получает boolean только о собственном отзыве в указанном диалоге; чужие conversation IDs не раскрывают чужие записи.
- Вставка отзыва и все операции UPDATE ... RETURNING на объявлениях работают после замены широкого SELECT на column-level grants.

## Storage

- `chat-media`: участник диалога может читать объект; пользователь вне диалога и anon не могут получить объект через authenticated-only policy или signed URL.
- `listing-photos` и `review-photos`: публичные URL доступны всем. Это ожидаемо для публичных фото; не загружать туда приватные материалы.

## Решение о выпуске

Сохранить SQL-выводы, ответы API для каждой роли и результаты ручных сценариев. Если хотя бы одна штатная операция интерфейса перестала работать, не менять production grants наугад: исправить клиентские запросы/миграцию в тестовой ветке и повторить весь набор.
