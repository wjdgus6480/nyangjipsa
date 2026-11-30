// 공공데이터 동기화: 카카오로 채운 전화번호는 공공데이터에 번호가 없으면 유지, 생기면 공공데이터 번호로
use nyangjipsa_api::{collector, phone};
use sqlx::PgPool;

async fn business(pool: &PgPool, phone: Option<&str>) {
    sqlx::query(
        "INSERT INTO animal_businesses
             (business_type, mng_no, name, road_address, phone, status_code, status_name, address_masked, location)
         VALUES ('hospital', 'H-1', '도담동물병원', '부산광역시 부산진구 망양로 973', $1, '01', '영업/정상', false,
                 ST_SetSRID(ST_MakePoint(129.06, 35.14), 4326)::geography)
         ON CONFLICT (business_type, mng_no) DO UPDATE SET phone = EXCLUDED.phone",
    )
    .bind(phone)
    .execute(pool)
    .await
    .unwrap();
}

async fn hospital_phone(pool: &PgPool) -> (Option<String>, Option<String>) {
    sqlx::query_as("SELECT phone, phone_source FROM hospitals WHERE external_id = 'H-1'")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn kakao_phone_survives_sync_until_public_phone_appears(pool: PgPool) {
    business(&pool, None).await;
    collector::sync_hospitals_from_businesses(&pool)
        .await
        .unwrap();
    assert_eq!(hospital_phone(&pool).await, (None, None));
    assert_eq!(phone::count_missing(&pool).await.unwrap(), 1);

    // 카카오로 채움 (fill_missing_hospital_phones 가 하는 일)
    sqlx::query("UPDATE hospitals SET phone = '051-123-4567', phone_source = 'kakao', phone_lookup_at = now() WHERE external_id = 'H-1'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(phone::count_missing(&pool).await.unwrap(), 0);

    // 공공데이터에 여전히 번호가 없으면 다음 동기화에도 유지
    collector::sync_hospitals_from_businesses(&pool)
        .await
        .unwrap();
    assert_eq!(
        hospital_phone(&pool).await,
        (Some("051-123-4567".into()), Some("kakao".into()))
    );

    // 공공데이터에 번호가 생기면 그 번호로 바뀜
    business(&pool, Some("051-999-0000")).await;
    collector::sync_hospitals_from_businesses(&pool)
        .await
        .unwrap();
    assert_eq!(
        hospital_phone(&pool).await,
        (Some("051-999-0000".into()), Some("public".into()))
    );
}

#[sqlx::test]
async fn not_found_is_not_retried_for_30_days(pool: PgPool) {
    business(&pool, Some("  ")).await;
    collector::sync_hospitals_from_businesses(&pool)
        .await
        .unwrap();
    assert_eq!(phone::count_missing(&pool).await.unwrap(), 1);
    sqlx::query("UPDATE hospitals SET phone_lookup_at = now() - interval '10 days' WHERE external_id = 'H-1'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(phone::count_missing(&pool).await.unwrap(), 0);
    sqlx::query("UPDATE hospitals SET phone_lookup_at = now() - interval '31 days' WHERE external_id = 'H-1'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(phone::count_missing(&pool).await.unwrap(), 1);
}
